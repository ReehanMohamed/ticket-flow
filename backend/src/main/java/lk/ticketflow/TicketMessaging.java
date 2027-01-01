package lk.ticketflow;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.*;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods=false)
@EnableScheduling
public class TicketMessaging {
    private static final Logger log = LoggerFactory.getLogger(TicketMessaging.class);
    private static final String QUEUE = "tf.ticket";
    private static final String DEAD = "tf.ticket.dead";
    private final RabbitTemplate rabbit;
    private final TicketRepository tickets;
    private final TicketService service;
    private final TransactionTemplate transactions;

    public TicketMessaging(RabbitTemplate rabbit, TicketRepository tickets,
                           TicketService service, TransactionTemplate transactions) {
        this.rabbit = rabbit;
        this.tickets = tickets;
        this.service = service;
        this.transactions = transactions;
    }

    @Bean
    Queue deadTickets() { return QueueBuilder.durable(DEAD).build(); }

    @Bean
    Queue ticketQueue() {
        return QueueBuilder.durable(QUEUE).deadLetterExchange("").deadLetterRoutingKey(DEAD).build();
    }

    @Scheduled(fixedDelay=1000)
    public void publish() {
        try {
            // One short transaction per confirmation. Drain a bounded batch per poll.
            for (int i=0; i<20; i++) {
                Boolean sent = transactions.execute(tx -> {
                    var candidate = tickets.nextPending();
                    if (candidate.isEmpty()) return false;
                    send(candidate.get());
                    tickets.published(candidate.get());
                    return true;
                });
                if (!Boolean.TRUE.equals(sent)) break;
            }
        } catch (RuntimeException ex) {
            log.warn("Ticket publish deferred until next poll ({})", ex.getClass().getSimpleName());
        }
    }

    private void send(long id) {
        var correlation = new CorrelationData();
        var message = MessageBuilder.withBody(Long.toString(id).getBytes(StandardCharsets.US_ASCII))
            .setContentType("text/plain")
            .setDeliveryMode(MessageDeliveryMode.PERSISTENT).build();
        rabbit.send("", QUEUE, message, correlation);
        try {
            var confirm = correlation.getFuture().get(5, TimeUnit.SECONDS);
            if (!confirm.isAck() || correlation.getReturned()!=null)
                throw new IllegalStateException("Ticket message was not routed and confirmed");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException ex) {
            throw new IllegalStateException(ex);
        }
    }

    // AUTO acknowledgement follows a successful return, after both transactions commit.
    @RabbitListener(queues=QUEUE, ackMode="AUTO")
    public void consume(Message message) {
        for (int attempt=1; attempt<=3; attempt++) {
            try {
                long id = Long.parseLong(new String(message.getBody(), StandardCharsets.US_ASCII));
                service.generate(id);
                service.mail(id);
                return;
            } catch (Exception failure) {
                log.warn("Ticket attempt {} failed ({})", attempt, failure.getClass().getSimpleName());
                if (attempt==3) throw new AmqpRejectAndDontRequeueException("Ticket processing failed",failure);
                try {
                    Thread.sleep(attempt * 1000L);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new org.springframework.amqp.ImmediateRequeueAmqpException("Worker interrupted",ex);
                }
            }
        }
    }
}
