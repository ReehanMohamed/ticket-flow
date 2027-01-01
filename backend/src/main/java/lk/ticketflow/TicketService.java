package lk.ticketflow;

import java.io.IOException;
import java.util.Optional;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TicketService {
    private final TicketRepository tickets;
    private final JavaMailSender mailpit;

    public TicketService(TicketRepository tickets, JavaMailSender mailpit) {
        this.tickets = tickets;
        this.mailpit = mailpit;
    }

    @Transactional(rollbackFor=Exception.class)
    public void generate(long paymentId) throws IOException {
        var ticket = tickets.lock(paymentId);
        if (ticket.pdf()==null) tickets.savePdf(paymentId, TicketPdf.render(ticket));
    }

    @Transactional
    public void mail(long paymentId) {
        var ticket = tickets.lock(paymentId);
        if (ticket.mailed()) return;
        if (ticket.pdf()==null) throw new IllegalStateException("Ticket PDF missing");
        mailpit.send(message -> {
            var helper = new MimeMessageHelper(message,true,"UTF-8");
            helper.setFrom("tickets@ticketflow.invalid");
            helper.setTo(ticket.email());
            helper.setSubject("TicketFlow demo ticket | " + ticket.reference());
            helper.setText("Your simulated reservation is confirmed.\n\n" + ticket.title()
                + "\nSeat " + ticket.seat() + " at " + ticket.venue()
                + "\nReference " + ticket.reference() + "\n\nDemo admission only. No money was collected.");
            helper.addAttachment("TicketFlow-" + ticket.reference() + ".pdf",
                new ByteArrayResource(ticket.pdf()), "application/pdf");
        });
        tickets.mailed(paymentId);
    }

    public Optional<TicketRepository.Download> owned(long id, long owner) {
        return tickets.owned(id,owner);
    }
}
