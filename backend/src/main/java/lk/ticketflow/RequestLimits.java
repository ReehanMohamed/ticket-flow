package lk.ticketflow;

import jakarta.servlet.http.*;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
public class RequestLimits implements WebMvcConfigurer {
    // Zero admits the request. A positive result is Retry-After in whole seconds.
    private static final DefaultRedisScript<Long> WINDOW = new DefaultRedisScript<>("""
        local count = redis.call('INCR', KEYS[1])
        if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
        if count <= tonumber(ARGV[1]) then return 0 end
        return math.max(1, math.ceil(redis.call('PTTL', KEYS[1]) / 1000))
        """, Long.class);

    private final StringRedisTemplate redis;
    private final Accounts accounts;

    public RequestLimits(StringRedisTemplate redis, Accounts accounts) {
        this.redis = redis;
        this.accounts = accounts;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                return !"POST".equals(request.getMethod())
                    || allow("tf:limit:login:" + clientIp(request), 5, response);
            }
        }).addPathPatterns("/api/v1/auth/login");

        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                if (!"POST".equals(request.getMethod())) return true;
                long owner = accounts.require(request).id();
                request.setAttribute("bookingOwner", owner);
                return allow("tf:limit:booking:" + owner, 10, response);
            }
        }).addPathPatterns("/api/v1/bookings");
    }

    private String clientIp(HttpServletRequest request) {
        String peer = request.getRemoteAddr();
        String forwarded = request.getHeader("X-Real-IP");
        if (forwarded != null && forwarded.matches("[0-9a-fA-F:.]{2,45}")) {
            try {
                // Only the internal proxy replaces this header with its TCP peer address.
                if (InetAddress.getByName("nginx").getHostAddress().equals(peer)) return forwarded;
            } catch (UnknownHostException ignored) {
                // Never accept a claimed address when proxy identity is unknown.
            }
        }
        return peer;
    }

    private boolean allow(String key, int limit, HttpServletResponse response) {
        try {
            Long retry = redis.execute(WINDOW, List.of(key), Integer.toString(limit));
            if (retry != null && retry == 0) return true;
            if (retry != null && retry > 0) {
                response.setHeader("Retry-After", retry.toString());
                response.setStatus(429);
                return false;
            }
        } catch (DataAccessException unavailable) {
            // Do not execute a login or seat claim without a confirmed allowance.
        }
        response.setStatus(503);
        return false;
    }
}
