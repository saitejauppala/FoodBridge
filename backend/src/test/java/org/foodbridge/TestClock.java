package org.foodbridge;

import java.time.*;
import java.util.concurrent.atomic.AtomicReference;

public final class TestClock extends Clock {
    private final AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2030-04-01T09:00:00Z"));
    @Override public ZoneId getZone() { return ZoneOffset.UTC; }
    @Override public Clock withZone(ZoneId zone) { return Clock.fixed(instant(),zone); }
    @Override public Instant instant() { return now.get(); }
    public void advance(long seconds) { now.updateAndGet(t -> t.plusSeconds(seconds)); }
}
