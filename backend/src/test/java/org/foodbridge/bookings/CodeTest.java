package org.foodbridge.bookings;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class CodeTest {
    @Test void leadingZerosArePartOfTheCode() {
        assertEquals("000007",Handover.sixDigits(7));
        assertEquals("000000",Handover.sixDigits(0));
        assertEquals("999999",Handover.sixDigits(999999));
    }
}
