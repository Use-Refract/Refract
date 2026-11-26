#if REFRACT_NATIVE_EDITOR
import AppKit
import LaTeXEditor
import WebKit

/// Owns the native source views shown over the editor region of the web workspace.
@MainActor
final class NativeEditorPanel: NSObject, NSTextViewDelegate {
    private struct Document {
        let scroll: NSScrollView
        let editor: LaTeXTextView
        let path: String
        var id: String
        var lastSentText: String
    }

    private weak var webView: WKWebView?
    private weak var container: NSView?
    private var documents: [String: Document] = [:]
    private var activePath: String?
    private var failedDocuments = Set<String>()
    private var activeID: String?
    private var pending: Task<Bool, Never>?
    private var pendingChanges: [String: Int] = [:]
    private var suppressSelection = false
    private var monitor: Any?

    init(webView: WKWebView, container: NSView) {
        self.webView = webView
        self.container = container
        super.init()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let path = self.activePath, let doc = self.documents[path],
                  doc.editor.window?.firstResponder === doc.editor else { return event }
            let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])
            let key = event.charactersIgnoringModifiers?.lowercased()
            if key == "z", doc.editor.isEditable {
                if flags == .command {
                    doc.editor.undoManager?.undo()
                    return nil
                }
                if flags == [.command, .shift] {
                    doc.editor.undoManager?.redo()
                    return nil
                }
            }
            guard flags == .command else { return event }
            let command: String?
            switch key {
            case "s": command = "save"
            case "\r": command = "compile"
            case "j": command = "sync"
            default: command = nil
            }
            guard let command else { return event }
            self.send(type: "command", document: doc, extra: ["command": command])
            return nil
        }
    }

    deinit {
        if let monitor { NSEvent.removeMonitor(monitor) }
    }

    func receive(_ body: Any) {
        guard let message = body as? [String: Any], let type = message["type"] as? String,
              let id = message["id"] as? String else { return }
        if type == "hide" {
            guard id == activeID else { return }
            if let key = activePath, let doc = documents[key] {
                if doc.editor.window?.firstResponder === doc.editor {
                    doc.editor.window?.makeFirstResponder(webView)
                }
                doc.scroll.isHidden = true
            }
            activePath = nil
            activeID = nil
            return
        }
        guard type == "sync", let path = message["path"] as? String,
              let projectID = message["projectId"] as? String,
              let source = message["text"] as? String,
              let selection = message["selection"] as? [String: Any],
              let from = selection["from"] as? Int, let to = selection["to"] as? Int,
              let rect = message["rect"] as? [String: Any],
              let x = rect["x"] as? Double, let y = rect["y"] as? Double,
              let width = rect["width"] as? Double, let height = rect["height"] as? Double,
              x.isFinite, y.isFinite, width.isFinite, height.isFinite,
              width > 0, height > 0,
              let container else { return }

        let key = projectID + "\0" + path
        if activePath != key { documents[activePath ?? ""]?.scroll.isHidden = true }
        let isNew = documents[key] == nil
        let doc = documents[key] ?? makeDocument(key: key, path: path, id: id)
        guard var current = documents[key] else { return }
        current.id = id
        documents[key] = current
        activePath = key
        activeID = id

        doc.scroll.frame = NSRect(x: x, y: y, width: width, height: height)
        doc.scroll.isHidden = false
        doc.editor.isEditable = !(message["readOnly"] as? Bool ?? false)
        let canRefresh = !failedDocuments.contains(key) && (isNew || pendingChanges[key, default: 0] == 0)
            && !doc.editor.hasMarkedText()
        if canRefresh
            && !doc.editor.string.utf16.elementsEqual(source.utf16) {
            doc.editor.setSource(source)
            current.lastSentText = source
            documents[key] = current
        }
        let count = (doc.editor.string as NSString).length
        if canRefresh, from >= 0, to >= from, to <= count {
            let target = NSRange(location: from, length: to - from)
            if doc.editor.selectedRange() != target {
                suppressSelection = true
                doc.editor.setSelectedRange(target)
                doc.editor.scrollRangeToVisible(target)
                suppressSelection = false
            }
        }
        if doc.scroll.superview == nil { container.addSubview(doc.scroll) }
        if message["focus"] as? Bool == true, doc.editor.window?.firstResponder !== doc.editor {
            doc.editor.window?.makeFirstResponder(doc.editor)
        }
    }

    private func makeDocument(key: String, path: String, id: String) -> Document {
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        let editor = LaTeXTextView()
        editor.frame = scroll.bounds
        editor.autoresizingMask = [.width]
        editor.textContainerInset = NSSize(width: 12, height: 8)
        editor.delegate = self
        editor.onSourceChanged = { [weak self, weak editor] source in
            guard let self, let editor, var doc = self.documents[key] else { return }
            let range = editor.selectedRange()
            let previousSource = doc.lastSentText
            doc.lastSentText = source
            self.documents[key] = doc
            self.pendingChanges[key, default: 0] += 1
            self.send(type: "change", document: doc, extra: [
                "text": source, "baseText": previousSource,
                "from": range.location, "to": NSMaxRange(range)
            ], changeKey: key)
        }
        scroll.documentView = editor
        let doc = Document(scroll: scroll, editor: editor, path: path, id: id, lastSentText: "")
        documents[key] = doc
        return doc
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        guard !suppressSelection, let editor = notification.object as? LaTeXTextView,
              let path = activePath, let doc = documents[path], doc.editor === editor,
              !editor.hasMarkedText() else { return }
        let range = editor.selectedRange()
        send(type: "selection", document: doc, extra: ["from": range.location, "to": NSMaxRange(range)])
    }

    private func send(type: String, document: Document, extra: [String: Any], changeKey: String? = nil) {
        var event: [String: Any] = ["type": type, "id": document.id, "path": document.path]
        extra.forEach { event[$0.key] = $0.value }
        let previous = pending
        pending = Task { @MainActor [weak self] in
            let previousOK = await previous?.value ?? true
            guard let self else { return false }
            defer {
                if let changeKey { self.pendingChanges[changeKey, default: 1] -= 1 }
            }
            guard let webView = self.webView else {
                if let changeKey { self.preserveForRecovery(changeKey) }
                return false
            }
            do {
                let acknowledged = try await webView.callAsyncJavaScript(
                    "return !window.dispatchEvent(new CustomEvent('refract-native-editor', {detail: event, cancelable: true}))",
                    arguments: ["event": event], in: nil, contentWorld: .page) as? Bool ?? false
                if !acknowledged, let changeKey { self.preserveForRecovery(changeKey) }
                return previousOK && (acknowledged || changeKey == nil)
            } catch {
                if let changeKey { self.preserveForRecovery(changeKey) }
                return false
            }
        }
    }

    /// Wait until all native edits are reflected in the page before it saves.
    func flush() async -> Bool {
        guard !documents.values.contains(where: { $0.editor.hasMarkedText() }) else { return false }
        let delivered = await pending?.value ?? true
        return delivered && failedDocuments.isEmpty
    }

    /// Retain the native snapshot if the web process can no longer receive it.
    func protectAfterWebProcessFailure() -> Bool {
        guard let key = activePath else { return !documents.isEmpty }
        preserveForRecovery(key)
        return true
    }

    private func preserveForRecovery(_ key: String) {
        guard failedDocuments.insert(key).inserted,
              let editor = documents[key]?.editor, let window = container?.window else { return }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = L("native.recovery.title", "Refract couldn't sync the native editor")
        alert.informativeText = L("native.recovery.message", "Your text is still in memory. Copy it before closing Refract.")
        alert.addButton(withTitle: L("native.recovery.copy", "Copy Source"))
        alert.addButton(withTitle: L("native.recovery.keepOpen", "Keep Open"))
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(editor.string, forType: .string)
            }
        }
    }
}
#endif
