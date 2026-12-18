package org.foodbridge.common;

import java.io.IOException;
import java.util.UUID;
import com.fasterxml.jackson.databind.cfg.*;
import com.fasterxml.jackson.databind.type.LogicalType;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.slf4j.*;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.*;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.*;
import org.springframework.web.servlet.config.annotation.*;

@Configuration
class WebConfig implements WebMvcConfigurer {
    private static final Logger log = LoggerFactory.getLogger(WebConfig.class);

    @Bean
    Jackson2ObjectMapperBuilderCustomizer strictStrings() {
        return builder -> builder.postConfigurer(mapper -> mapper.coercionConfigFor(LogicalType.Textual)
            .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
            .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
            .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail));
    }

    @org.springframework.stereotype.Component
    @Order(Ordered.HIGHEST_PRECEDENCE)
    static class TraceFilter extends OncePerRequestFilter {
            @Override protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res,
                                                      FilterChain chain) throws ServletException, IOException {
                long start = System.nanoTime();
                String id = UUID.randomUUID().toString();
                req.setAttribute("traceId", id);
                res.setHeader("X-Trace-Id", id);
                try {
                    chain.doFilter(req, res);
                } finally {
                    Object op = req.getAttribute("operation");
                    log.info("operation={} traceId={} status={} elapsedMs={}", op == null ? "unmatched" : op,
                             id, res.getStatus(), (System.nanoTime() - start) / 1_000_000);
                }
            }
    }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
                if (!(handler instanceof HandlerMethod method)) throw Failure.missing();
                req.setAttribute("operation", method.getMethod().getName());
                boolean query = false, body = false;
                for (var p : method.getMethodParameters()) {
                    query |= p.hasParameterAnnotation(RequestParam.class);
                    body |= p.hasParameterAnnotation(RequestBody.class);
                }
                if (!query && !req.getParameterMap().isEmpty()) throw Failure.bad("query", "Unexpected query parameter.");
                if (!body && (req.getContentLengthLong() > 0 || req.getHeader("Transfer-Encoding") != null))
                    throw Failure.bad("body", "Send no request body.");
                if ("HEAD".equals(req.getMethod())) throw Failure.missing();
                return true;
            }
        }).addPathPatterns("/api/**");
    }
}
