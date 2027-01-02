package lk.ticketflow;

import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.google.zxing.qrcode.encoder.Encoder;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.*;

final class TicketPdf {
    private static final int INK=0x103e3c, GREEN=0xbbf4cd, ORANGE=0xff865c, PAPER=0xf7f6ef;
    private static final DateTimeFormatter DATE = DateTimeFormatter
        .ofPattern("EEE, dd MMM uuuu   /   HH:mm", Locale.ENGLISH).withZone(ZoneId.of("Asia/Colombo"));
    private final PDPageContentStream canvas;
    private final PDFont regular = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    private final PDFont bold = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);

    private TicketPdf(PDPageContentStream canvas) { this.canvas = canvas; }

    static byte[] render(TicketRepository.Details ticket) throws IOException {
        try (var doc = new PDDocument(); var bytes = new ByteArrayOutputStream()) {
            var page = new PDPage(new PDRectangle(720, 328));
            doc.addPage(page);
            doc.getDocumentInformation().setTitle("TicketFlow | Demo admission");
            try (var stream = new PDPageContentStream(doc,page)) {
                new TicketPdf(stream).draw(ticket);
            }
            doc.save(bytes);
            return bytes.toByteArray();
        }
    }

    private void draw(TicketRepository.Details t) throws IOException {
        box(0,0,720,328,PAPER);
        box(490,0,230,328,INK);
        box(0,320,490,8,ORANGE);
        text("TicketFlow",32,272,25,INK,bold,180);
        box(156,272,6,6,ORANGE);
        text("DEMO ADMISSION",340,275,11,INK,bold,130);
        text(t.title(),32,211,34,INK,bold,424);
        text(t.venue(),33,182,17,INK,regular,422);
        box(32,160,423,1,0xc4d6cd);
        text("SRI LANKA TIME   /   UTC +05:30",33,135,10,INK,bold,260);
        text(DATE.format(t.startsAt()),33,108,16,INK,bold,270);
        text("MOCK PAYMENT",335,135,10,INK,bold,120);
        text("LKR " + t.amount(),335,108,16,INK,bold,120);
        text("TICKET REFERENCE",33,61,10,INK,bold,200);
        text(t.reference().toString(),33,37,14,INK,regular,420);
        text("SEAT",519,279,12,GREEN,bold,55);
        text(t.seat(),594,270,38,0xffffff,bold,100);
        box(520,67,170,170,0xffffff);
        qr(t.reference().toString());
        text("SIMULATED   /   NO CASH VALUE",520,33,10,GREEN,bold,170);
    }

    static byte[] qrPng(java.util.UUID reference) throws IOException {
        try {
            var matrix = Encoder.encode(reference.toString(), ErrorCorrectionLevel.M).getMatrix();
            int scale=8, margin=4, side=(matrix.getWidth()+2*margin)*scale;
            var image = new java.awt.image.BufferedImage(side,side,java.awt.image.BufferedImage.TYPE_BYTE_BINARY);
            var graphics = image.createGraphics();
            try {
                graphics.setColor(java.awt.Color.WHITE);
                graphics.fillRect(0,0,side,side);
                graphics.setColor(java.awt.Color.BLACK);
                for (int y=0; y<matrix.getHeight(); y++)
                    for (int x=0; x<matrix.getWidth(); x++)
                        if (matrix.get(x,y)==1)
                            graphics.fillRect((x+margin)*scale,(y+margin)*scale,scale,scale);
            } finally { graphics.dispose(); }
            var bytes = new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(image,"png",bytes);
            return bytes.toByteArray();
        } catch (com.google.zxing.WriterException ex) {
            throw new IOException("Cannot encode ticket reference",ex);
        }
    }

    private void qr(String reference) throws IOException {
        try {
            var matrix = Encoder.encode(reference, ErrorCorrectionLevel.M).getMatrix();
            int n = matrix.getWidth();
            int scale = 170 / (n + 8);
            float inset = (170 - n * scale) / 2f;
            canvas.setNonStrokingColor(0f);
            for (int y=0; y<n; y++) {
                for (int x=0; x<n; x++) {
                    if (matrix.get(x,y)==1)
                        canvas.addRect(520+inset+x*scale,67+inset+(n-1-y)*scale,scale,scale);
                }
            }
            canvas.fill();
        } catch (com.google.zxing.WriterException ex) {
            throw new IOException("Cannot encode ticket reference",ex);
        }
    }

    private void color(int rgb) throws IOException {
        canvas.setNonStrokingColor(((rgb>>16)&255)/255f, ((rgb>>8)&255)/255f, (rgb&255)/255f);
    }

    private void box(float x,float y,float w,float h,int rgb) throws IOException {
        color(rgb);
        canvas.addRect(x,y,w,h);
        canvas.fill();
    }

    private void text(String value,int x,int y,int size,int rgb,PDFont font,int width) throws IOException {
        float fit = Math.min(size,width*1000f/Math.max(1,font.getStringWidth(value)));
        color(rgb);
        canvas.beginText();
        canvas.setFont(font,fit);
        canvas.newLineAtOffset(x,y);
        canvas.showText(value);
        canvas.endText();
    }
}
