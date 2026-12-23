package com.meshnet.offline

import kotlin.test.*

class DialSlotsTest {
    @Test fun unsignedKeysIgnorePort() {
        assertEquals(0xff008001L, advertKey(byteArrayOf(-1, 0, -128, 1, 2, 3)))
        assertTrue(advertKey(byteArrayOf(127, -1, -1, -1)) < advertKey(byteArrayOf(-128, 0, 0, 0)))
    }

    @Test fun retryAndCapacity() {
        val slots = DialSlots(2)
        assertTrue(slots.reserve(1, 1, 0))
        assertFalse(slots.reserve(2, 1, 0))
        slots.finishAttempt(1)
        assertTrue(slots.reserve(1, 0, 1))
        slots.connected(1)
        slots.finishAttempt(1)
        assertFalse(slots.reserve(1, 1, 2))
        slots.closed(1, 30)
        assertFalse(slots.reserve(1, 0, 29))
        assertTrue(slots.reserve(1, 0, 30))
    }

    @Test fun otherPeersCannotPushOutACooldown() {
        val slots = DialSlots(5)
        slots.closed(1, 30_000)
        for (tag in 2L..40L) slots.closed(tag, 30_000)
        assertFalse(slots.reserve(1, 0, 29_999))
        assertTrue(slots.reserve(1, 0, 30_000))
    }

    @Test fun immediateCloseCannotReleaseNewAttempt() {
        val slots = DialSlots(2)
        assertTrue(slots.reserve(1, 0, 0))
        slots.connected(1)
        slots.closed(1, 0)
        assertFalse(slots.reserve(1, 0, 1))
        slots.finishAttempt(1)
        assertTrue(slots.reserve(1, 0, 2))
    }
}
