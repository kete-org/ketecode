package ai.ketecode.jetbrains.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Test
import org.w3c.dom.Element
import javax.xml.parsers.DocumentBuilderFactory

class PluginDescriptorTest {
    // The Plugin Verifier calls the plugin compatible without this, so only this test catches it.
    @Test
    fun `the chat's browser plugin is an optional dependency`() {
        val loader = javaClass.classLoader
        // The test classpath holds the IDE's own plugin descriptors too.
        val descriptor = loader.getResources("META-INF/plugin.xml").asSequence()
            .map { url -> url.openStream().use { DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(it).documentElement } }
            .single { root -> root.getElementsByTagName("id").item(0)?.textContent?.trim() == "ai.ketecode.kete-code" }
        val nodes = descriptor.getElementsByTagName("depends")
        val jcef = (0 until nodes.length).map { nodes.item(it) as Element }
            .singleOrNull { it.textContent.trim() == "com.intellij.modules.jcef" }
        assertNotNull(jcef, "2026.2 and later give the plugin the JCEF classes only through this dependency")
        // Required, it would keep the plugin from loading in IDEs before 2025.3.1, which don't know the id.
        assertEquals("true", jcef!!.getAttribute("optional"))
        val config = jcef.getAttribute("config-file")
        assertNotNull(loader.getResource("META-INF/$config"), "META-INF/$config is missing")
    }
}
