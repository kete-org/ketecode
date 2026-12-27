package ai.ketecode.jetbrains.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class ProposalTest {
    private val header = "Index: src/app.ts\n===\n--- src/app.ts\n+++ src/app.ts\n"

    private fun request(action: String, files: List<Any?>) =
        mapOf("id" to "per_1", "sessionID" to "ses_1", "action" to action, "metadata" to mapOf("files" to files))

    private val file = mapOf("file" to "src/app.ts", "patch" to header)

    @Test
    fun `an edit request carries its patches`() {
        val expected = Proposal("per_1", "ses_1", listOf(Proposal.File("src/app.ts", header)))
        assertEquals(expected, Proposal.of(request("edit", listOf(file))))
        assertEquals(Change.Asked("ses_1", "edit", expected), Events.reduce(Events.EMPTY, Event("permission.asked", request("edit", listOf(file)))).change)
    }

    @Test
    fun `nothing for other requests, or when a file can't be shown`() {
        assertNull(Proposal.of(null))
        assertNull(Proposal.of(request("shell", listOf(file))))
        assertNull(Proposal.of(request("edit", emptyList())))
        assertNull(Proposal.of(request("edit", listOf(file, mapOf("file" to "b.ts")))))
        assertNull(Proposal.of(mapOf("id" to "per_1", "sessionID" to "ses_1", "action" to "edit")))
    }

    @Test
    fun `a change in the middle of a file gives both whole files`() {
        val current = (1..10).joinToString("") { "line $it\n" }
        val patch = "$header@@ -4,3 +4,4 @@\n line 4\n-line 5\n+line five\n+line 5b\n line 6\n"
        assertEquals(Proposal.Sides(current, current.replace("line 5\n", "line five\nline 5b\n"), false), Proposal.sides(patch, current))
    }

    @Test
    fun `later hunks, new and deleted files`() {
        assertEquals("b\nc\nd\ne\n", Proposal.sides("$header@@ -1,2 +1,1 @@\n-a\n b\n@@ -4,1 +3,2 @@\n d\n+e\n", "a\nb\nc\nd\n").after)
        assertEquals(Proposal.Sides("", "one\n", false), Proposal.sides("$header@@ -0,0 +1,1 @@\n+one\n", null))
        assertEquals(Proposal.Sides("one\n", "", false), Proposal.sides("$header@@ -1,1 +0,0 @@\n-one\n", "one\n"))
    }

    @Test
    fun `CRLF, a byte order mark and a missing last newline`() {
        assertEquals("a\r\nc\r\n", Proposal.sides("$header@@ -1,2 +1,2 @@\n a\r\n-b\r\n+c\r\n", "\uFEFFa\r\nb\r\n").after)
        assertEquals("b", Proposal.sides("$header@@ -1,1 +1,1 @@\n-a\n+b\n\\ No newline at end of file\n", "a\n").after)
    }

    @Test
    fun `a patch that doesn't fit the file gives only the changed part`() {
        val patch = "$header@@ -4,2 +4,2 @@\n same\n-old\n+new\n"
        for (current in listOf("another file\n", null))
            assertEquals(Proposal.Sides("same\nold\n", "same\nnew\n", true), Proposal.sides(patch, current))
    }
}
