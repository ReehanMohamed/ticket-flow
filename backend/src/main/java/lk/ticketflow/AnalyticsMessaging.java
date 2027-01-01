package lk.ticketflow;

import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.backoff.FixedBackOff;
import tools.jackson.databind.ObjectMapper;
import lk.ticketflow.AnalyticsRepository.Activity;

@Configuration(proxyBeanMethods=false)
public class AnalyticsMessaging {
    static final String TOPIC = "ticketflow.activity.v1";
    private static final Logger log = LoggerFactory.getLogger(AnalyticsMessaging.class);
    private final AnalyticsRepository repository;
    private final KafkaTemplate<String,String> kafka;
    private final ObjectMapper json;
    private final TransactionTemplate transactions;

    public AnalyticsMessaging(AnalyticsRepository repository, KafkaTemplate<String,String> kafka,
                              ObjectMapper json, TransactionTemplate transactions) {
        this.repository = repository;
        this.kafka = kafka;
        this.json = json;
        this.transactions = transactions;
    }

    @Bean
    NewTopic activityTopic() {
        return TopicBuilder.name(TOPIC).partitions(3).replicas(1).build();
    }

    @Bean
    DefaultErrorHandler analyticsErrorHandler() {
        return new DefaultErrorHandler(new FixedBackOff(1000L, FixedBackOff.UNLIMITED_ATTEMPTS));
    }

    @Scheduled(fixedDelay=1000)
    public void publish() {
        try {
            transactions.executeWithoutResult(tx -> {
                for (Activity event : repository.pendingBatch()) {
                    try {
                        kafka.send(TOPIC, Long.toString(event.bookingId()), json.writeValueAsString(event))
                            .get(9, TimeUnit.SECONDS);
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new IllegalStateException(ex);
                    } catch (ExecutionException | TimeoutException ex) {
                        throw new IllegalStateException(ex);
                    }
                    repository.published(event);
                }
            });
        } catch (RuntimeException ex) {
            // A partial batch may be redelivered after rollback. Facts are keyed by booking and kind.
            log.warn("Analytics batch deferred until next poll ({})",ex.getClass().getSimpleName());
        }
    }

    @Transactional
    @KafkaListener(topics=TOPIC, groupId="ticketflow-analytics-v1")
    public void consume(ConsumerRecord<String,String> record) {
        Activity activity = json.readValue(record.value(),Activity.class);
        if (!Long.toString(activity.bookingId()).equals(record.key()))
            throw new IllegalArgumentException("Unexpected analytics record key");
        repository.record(activity,record.partition(),record.offset());
    }
}
