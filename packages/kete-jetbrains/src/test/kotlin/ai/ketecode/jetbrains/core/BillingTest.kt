package ai.ketecode.jetbrains.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class BillingTest {
    private val url = "https://platform.example/billing"
    private val status = mapOf("available" to true, "plan" to "Pro", "credits" to "1,234.56", "low" to false, "url" to url)

    @Test
    fun `reads the runtime's answer, and shows nothing for anything unexpected`() {
        assertEquals(Billing.Status("Pro", "1,234.56", false, url), Billing.status(status))
        for (bad in listOf(null, "x", mapOf("available" to false), mapOf("available" to true), status + ("credits" to 3L)))
            assertNull(Billing.status(bad))
    }

    @Test
    fun `only an https page, or http on this machine, can be opened`() {
        assertEquals("http://localhost:3000/billing", Billing.status(status + ("url" to "http://localhost:3000/billing"))?.url)
        for (bad in listOf("http://platform.example/billing", "file:///etc/passwd", "jetbrains://x", "not a url", null))
            assertNull(Billing.status(status + ("url" to bad))?.url)
    }

    @Test
    fun `notices say whether the chat already shows them`() {
        fun notice(kind: String) = Billing.notice(Event("rpc.kete.billing.notice", mapOf("sessionID" to "s1", "kind" to kind, "message" to "Low", "url" to url)))
        assertEquals(Billing.Notice("s1", "Low", url, false), notice("low-balance"))
        assertTrue(notice("credits-exhausted")!!.inChat)
        assertNull(Billing.notice(Event("session.status", mapOf("sessionID" to "s1", "message" to "Low"))))
        assertNull(Billing.notice(Event("rpc.kete.billing.notice", "x")))
    }

    @Test
    fun `the status bar shows the balance only when signed in`() {
        val signedIn = AccountState.Known(Account.SignedIn("Acme", "https://p", "https://g", "Keychain", emptyList()))
        val running = RuntimeStatus.Running("u")
        val bar = StatusText.bar(running, signedIn, 0, Billing.status(status))
        assertEquals("Kete · Acme · 1,234.56 credits", bar.text)
        assertTrue(bar.tooltip.contains("Balance: 1,234.56 credits (Pro plan)"))
        val low = StatusText.bar(running, signedIn, 0, Billing.status(status + ("low" to true)))
        assertEquals("Kete · Acme · 1,234.56 credits (low)", low.text)
        assertFalse(StatusText.bar(running, AccountState.Known(Account.SignedOut(emptyList())), 0, Billing.status(status)).text.contains("credits"))
    }
}
