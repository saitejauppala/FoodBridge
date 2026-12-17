package org.foodbridge.common;

import java.time.Duration;
import java.util.List;

public final class Failure extends RuntimeException {
    public record FieldError(String field, String message) {}
    public record Problem(int status, String code, String message, String traceId, List<FieldError> fieldErrors) {}

    public final int status;
    public final String code;
    public final String field;
    public final long retry;

    private Failure(int status, String code, String field, String message, long retry) {
        super(message);
        this.status = status;
        this.code = code;
        this.field = field;
        this.retry = retry;
    }

    public Problem problem(String trace) {
        return new Problem(status, code, getMessage(), trace,
            field == null ? List.of() : List.of(new FieldError(field, getMessage())));
    }

    public static Failure bad(String field, String message) {
        return new Failure(400, "INVALID_INPUT", field, message, 0);
    }

    public static Failure unauthorized() {
        return new Failure(401, "UNAUTHORIZED", null, "Sign in with valid credentials.", 0);
    }

    public static Failure forbidden() {
        return new Failure(403, "FORBIDDEN", null, "Your account cannot perform this action.", 0);
    }

    public static Failure missing() {
        return new Failure(404, "NOT_FOUND", null, "This record is unavailable.", 0);
    }

    public static Failure conflict(String code, String message) {
        return new Failure(409, code, null, message, 0);
    }

    public static Failure stock(String amount) {
        return new Failure(409, "INSUFFICIENT_STOCK", "quantity", "Choose at most " + amount + ".", 0);
    }

    public static Failure invalid(String field, String message) {
        return new Failure(422, "BUSINESS_RULE", field, message, 0);
    }

    public static Failure limit(Duration wait) {
        return new Failure(429, "RATE_LIMITED", null, "Please wait before retrying.",
            Math.max(1, wait.toSeconds() + (wait.getNano() == 0 ? 0 : 1)));
    }

    public static Failure unexpected() {
        return new Failure(500, "INTERNAL_ERROR", null, "An unexpected error occurred. Keep the trace ID.", 0);
    }
}
