package com.meshnet.offline

/** Unsigned wire order. Ignore the last two service bytes (PSM). */
internal fun advertKey(data: ByteArray): Long {
    var key = 0L
    for (i in 0..3) key = (key shl 8) or (data[i].toLong() and 255L)
    return key
}

private const val MAX_COOLDOWNS = 256   // bounds memory only; expired entries are dropped in reserve()

/** Pending attempts can overlap a newly opened link until the dialer exits. */
internal class DialSlots(private val limit: Int) {
    private val attempts = mutableSetOf<Long>()
    private val active = mutableSetOf<Long>()
    private val cooldown = LinkedHashMap<Long, Long>()

    @Synchronized fun reserve(tag: Long, links: Int, now: Long): Boolean {
        cooldown.values.removeIf { it <= now }
        if (links + attempts.size >= limit || tag in active || tag in cooldown) return false
        return attempts.add(tag)
    }

    @Synchronized fun connected(tag: Long) { active.add(tag) }
    @Synchronized fun finishAttempt(tag: Long) { attempts.remove(tag) }

    @Synchronized fun closed(tag: Long, until: Long) {
        active.remove(tag)
        if (until == 0L) return
        if (cooldown.size >= MAX_COOLDOWNS) cooldown.remove(cooldown.keys.first())
        cooldown[tag] = until
    }
}
