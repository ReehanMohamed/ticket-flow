package lk.ticketflow;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;

@Component
public class ApiFilter extends OncePerRequestFilter {
    @Value("${INSTANCE_ID:app-1}")
    private String instance;

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        response.setHeader("X-Instance-ID",instance);
        // Same-origin API only. Never enable permissive CORS with credentialed requests.
        if (!"GET".equals(request.getMethod()) && !"HEAD".equals(request.getMethod())
                && !"ticketflow".equals(request.getHeader("X-TicketFlow"))) {
            response.sendError(403);
            return;
        }
        if (request.getRequestURI().startsWith("/api/"))
            response.setHeader("Cache-Control", "private, no-store");
        response.setHeader("X-Frame-Options","DENY");
        response.setHeader("X-Content-Type-Options","nosniff");
        chain.doFilter(request,response);
    }
}
