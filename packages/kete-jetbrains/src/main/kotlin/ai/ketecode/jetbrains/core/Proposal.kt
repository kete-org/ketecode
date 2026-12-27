package ai.ketecode.jetbrains.core

// An edit waiting for approval, as a diff (mirrors packages/kete-vscode/src/proposal.ts): the runtime
// sends the proposed patches with the permission request (`permission.asked`, metadata.files).

data class Proposal(val id: String, val sessionID: String, val files: List<File>) {
    data class File(val file: String, val patch: String)

    /** Both sides of a proposed change; `partial` when only the changed part could be shown. */
    data class Sides(val before: String, val after: String, val partial: Boolean)

    companion object {
        /** The proposed edit in a permission request, or null when it asks for something else. */
        fun of(request: Any?): Proposal? {
            val data = request.asObject() ?: return null
            val id = data.string("id") ?: return null
            val session = data.string("sessionID") ?: return null
            if (data.string("action") != "edit") return null
            val items = data["metadata"].asObject()?.get("files").asList().orEmpty()
            val files = items.mapNotNull { item ->
                val entry = item.asObject() ?: return@mapNotNull null
                File(entry.string("file") ?: return@mapNotNull null, entry.string("patch") ?: return@mapNotNull null)
            }
            // A file that can't be shown must not be approved from a diff that leaves it out.
            return if (files.isEmpty() || files.size != items.size) null else Proposal(id, session, files)
        }

        /**
         * `current` is the file on disk, null when it doesn't exist or isn't readable here. A patch that
         * doesn't fit it gives only the changed part, never a guess at the whole file.
         */
        fun sides(patch: String, current: String?): Sides {
            // The runtime compares the text without its byte order mark.
            val text = current?.removePrefix("\uFEFF")
            return try {
                Sides(text ?: "", ReviewDiff.after(patch, text), false)
            } catch (_: ReviewException) {
                val (before, after) = ReviewDiff.changedPart(patch)
                Sides(before, after, true)
            }
        }
    }
}
