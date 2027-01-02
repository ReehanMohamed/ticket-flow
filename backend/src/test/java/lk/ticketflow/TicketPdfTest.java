package lk.ticketflow;

import java.time.Instant;
import java.util.UUID;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TicketPdfTest {
    @Test
    void walletPngDecodesToTicketReference() throws Exception {
        var reference = UUID.randomUUID();
        var image = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(TicketPdf.qrPng(reference)));
        int w=image.getWidth(), h=image.getHeight();
        var pixels = new RGBLuminanceSource(w,h,image.getRGB(0,0,w,h,null,0,w));
        var decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(pixels)));
        assertEquals(reference.toString(),decoded.getText());
    }

    @Test
    void renderedTicketContainsOnlyTheReferenceInItsQrCode() throws Exception {
        UUID reference = UUID.randomUUID();
        var ticket = new TicketRepository.Details(reference,"Campus Cricket Cup","Kelaniya",
            Instant.parse("2027-03-20T10:30:00Z"),"A12",500,"demo@example.invalid",null,false);
        try (var pdf = Loader.loadPDF(TicketPdf.render(ticket))) {
            assertEquals(1,pdf.getNumberOfPages());
            String text = new PDFTextStripper().getText(pdf);
            for (String expected : new String[]{"TicketFlow",ticket.title(),ticket.venue(),"16:00",
                    "A12","LKR 500",reference.toString(),"DEMO ADMISSION"})
                assertTrue(text.contains(expected),expected);
            assertFalse(text.contains(ticket.email()));
            var image = new PDFRenderer(pdf).renderImageWithDPI(0,144);
            int w=image.getWidth(), h=image.getHeight();
            var pixels = new RGBLuminanceSource(w,h,image.getRGB(0,0,w,h,null,0,w));
            var decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(pixels)));
            assertEquals(reference.toString(), decoded.getText());
        }
    }
}
