package ai.ketecode.jetbrains.core

import java.net.URI

// The credit balance and billing notices from the runtime's `kete.billing` RPC (mirrors
// packages/kete-vscode/src/billing.ts). Answers are external input: anything unexpected means
// "nothing to show" (an older runtime has no such RPC).

object Billing {
    const val STATUS_PATH = "/api/rpc/kete.billing/status"
    const val CHANGED = "rpc.kete.billing.changed"
    private const val NOTICE = "rpc.kete.billing.notice"

    data class Status(val plan: String, val credits: String, val low: Boolean, val url: String?)

    /** `inChat`: the chat shows the same text as the session's error. */
    data class Notice(val sessionID: String, val message: String, val url: String?, val inChat: Boolean)

    fun status(value: Any?): Status? {
        val data = value.asObject() ?: return null
        if (data.bool("available") != true) return null
        return Status(data.string("plan") ?: return null, data.string("credits") ?: return null, data.bool("low") == true, page(data.string("url")))
    }

    fun notice(event: Event): Notice? {
        if (event.type != NOTICE) return null
        val data = event.data.asObject() ?: return null
        val kind = data.string("kind")
        return Notice(
            data.string("sessionID") ?: return null,
            (data.string("message") ?: return null).take(500),
            page(data.string("url")),
            kind == "credits-exhausted" || kind == "spend-limit",
        )
    }

    /** The runtime already checked that the page is on the signed-in platform; never browse to another scheme. */
    private fun page(value: String?): String? {
        val uri = value?.let { runCatching { URI(it) }.getOrNull() } ?: return null
        val local = uri.scheme == "http" && uri.host in setOf("localhost", "127.0.0.1", "[::1]")
        return if (uri.host != null && (uri.scheme == "https" || local)) value else null
    }
}
