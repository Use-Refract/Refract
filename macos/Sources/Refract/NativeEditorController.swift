#if canImport(LaTeXEditor)
import AppKit
import Foundation
import LaTeXEditor
import LaTeXCore
import PDFKit
import RefractCore

/// The experimental workspace edits one managed project's main file at a time.
@MainActor
final class NativeEditorController: NSViewController {
    private struct Project: Decodable {
        let id: String
        let name: String
        let mainFile: String

        enum CodingKeys: String, CodingKey {
            case id, name
            case mainFile = "main_file"
        }
    }

    private struct CompileResult: Decodable {
        struct Problem: Decodable {
            let severity: String
            let file: String?
            let line: Int?
            let message: String
        }

        let ok: Bool
        let output: String
        let problems: [Problem]?
        let pdf: String?
    }

    private enum RequestError: Error {
        case server(Int)
        case invalidResponse
        case invalidText
    }

    private var serverURL: URL
    private var token: String
    private var projects: [Project] = []
    private var currentProject: Project?
    private var savedSource = ""
    private var isBusy = false
    private var connected = true
    private var connectionGeneration = 0
    private var isLoadingProjects = false

    private let projectPicker = NSPopUpButton()
    private let editor = LaTeXTextView()
    private let pdfView = PDFView()
    private let status = NSTextField(wrappingLabelWithString: "")
    private let output = NSTextView()
    private let saveButton = NSButton()
    private let compileButton = NSButton()
    private let completionButton = NSButton()
    private let reloadButton = NSButton()

    init(url: URL, token: String) {
        serverURL = url
        self.token = token
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func loadView() {
        let root = NSView()
        view = root

        projectPicker.target = self
        projectPicker.action = #selector(projectSelected)
        projectPicker.setContentHuggingPriority(.defaultLow, for: .horizontal)
        saveButton.title = L("native.save", "Save")
        saveButton.target = self
        saveButton.action = #selector(savePressed)
        saveButton.keyEquivalent = "s"
        compileButton.title = L("native.compile", "Compile")
        compileButton.target = self
        compileButton.action = #selector(compilePressed)
        compileButton.keyEquivalent = "\r"
        completionButton.title = L("native.complete", "Complete")
        completionButton.target = self
        completionButton.action = #selector(showCompletions)
        reloadButton.title = L("native.projects.reload", "Reload Projects")
        reloadButton.target = self
        reloadButton.action = #selector(reloadProjects)

        let toolbar = NSStackView(views: [projectPicker, reloadButton, saveButton, compileButton, completionButton])
        toolbar.spacing = 8
        toolbar.edgeInsets = NSEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)

        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        editor.frame = NSRect(origin: .zero, size: NSSize(width: 600, height: 500))
        editor.autoresizingMask = [.width]
        editor.textContainerInset = NSSize(width: 12, height: 12)
        editor.onSourceChanged = { [weak self] _ in
            guard let self else { return }
            self.showStatus(self.sameText(self.editor.string, self.savedSource)
                ? L("native.saved", "Saved.")
                : L("native.unsaved", "Unsaved changes."))
            self.updateControls()
        }
        scroll.documentView = editor

        pdfView.autoScales = true
        let split = NSSplitView()
        split.isVertical = true
        split.dividerStyle = .thin
        split.addArrangedSubview(scroll)
        split.addArrangedSubview(pdfView)

        output.isEditable = false
        output.isSelectable = true
        output.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        let outputScroll = NSScrollView()
        outputScroll.hasVerticalScroller = true
        outputScroll.documentView = output
        output.frame = NSRect(x: 0, y: 0, width: 600, height: 75)
        output.autoresizingMask = [.width]

        status.textColor = .secondaryLabelColor
        let bottom = NSStackView(views: [status, outputScroll])
        bottom.orientation = .vertical
        bottom.alignment = .leading
        bottom.spacing = 4
        bottom.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 10, right: 12)

        [toolbar, split, bottom].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview($0)
        }
        NSLayoutConstraint.activate([
            toolbar.topAnchor.constraint(equalTo: root.topAnchor),
            toolbar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            toolbar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            split.topAnchor.constraint(equalTo: toolbar.bottomAnchor),
            split.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            split.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            split.bottomAnchor.constraint(equalTo: bottom.topAnchor),
            bottom.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            bottom.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bottom.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            outputScroll.heightAnchor.constraint(equalToConstant: 72),
            outputScroll.widthAnchor.constraint(equalTo: bottom.widthAnchor, constant: -24)
        ])
        updateControls()
        Task { await loadProjects() }
    }

    var needsCloseProtection: Bool {
        isBusy || editor.hasMarkedText() || (currentProject != nil && !sameText(editor.string, savedSource))
    }

    /// Keep an unsaved buffer when the supervisor restarts its server.
    func reconnect(url: URL, token: String) {
        serverURL = url
        self.token = token
        connected = true
        connectionGeneration += 1
        guard isViewLoaded else { return }
        updateControls()
        if currentProject == nil { Task { await loadProjects() } }
    }

    func disconnect() {
        connected = false
        connectionGeneration += 1
        guard isViewLoaded else { return }
        showError(L("native.disconnected", "Server disconnected. Your text is still here."))
        updateControls()
    }

    /// A failed or unfinished save leaves the buffer available to retry.
    func flush() async -> Bool {
        guard isViewLoaded else { return true }
        guard !isBusy && !editor.hasMarkedText() else { return false }
        return await save()
    }

    private func sameText(_ lhs: String, _ rhs: String) -> Bool {
        lhs.utf16.elementsEqual(rhs.utf16)
    }

    private func updateControls() {
        let hasProject = currentProject != nil
        editor.isEditable = hasProject && !isBusy
        projectPicker.isEnabled = connected && !isBusy && !isLoadingProjects && !projects.isEmpty
        reloadButton.isEnabled = connected && !isBusy && !isLoadingProjects
        saveButton.isEnabled = connected && hasProject && !isBusy && !sameText(editor.string, savedSource)
        compileButton.isEnabled = connected && hasProject && !isBusy
        completionButton.isEnabled = hasProject && !isBusy
    }

    private func request(_ path: String, method: String = "GET", query: [URLQueryItem] = [],
                         body: Data? = nil, timeout: TimeInterval = 30) async throws -> Data {
        guard connected else { throw RequestError.invalidResponse }
        let generation = connectionGeneration
        let endpoint = serverURL.appendingPathComponent(path)
        guard var components = URLComponents(url: endpoint, resolvingAgainstBaseURL: false) else {
            throw RequestError.invalidResponse
        }
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw RequestError.invalidResponse }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("1", forHTTPHeaderField: "X-Refract")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("\(embedCookieName)=\(token)", forHTTPHeaderField: "Cookie")
        request.httpBody = body
        if body != nil { request.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard connected && generation == connectionGeneration else { throw RequestError.invalidResponse }
        guard let response = response as? HTTPURLResponse else { throw RequestError.invalidResponse }
        guard (200..<300).contains(response.statusCode) else { throw RequestError.server(response.statusCode) }
        return data
    }

    private func projectPath(_ project: Project, _ component: String = "") -> String {
        let base = "api/projects/\(project.id)"
        return component.isEmpty ? base : "\(base)/\(component)"
    }

    private func showError(_ message: String) {
        status.stringValue = message
        status.textColor = .systemRed
    }

    private func showStatus(_ message: String) {
        status.stringValue = message
        status.textColor = .secondaryLabelColor
    }

    private func loadProjects() async {
        guard !isBusy && !isLoadingProjects else { return }
        isLoadingProjects = true
        updateControls()
        defer { isLoadingProjects = false; updateControls() }
        do {
            let data = try await request("api/projects")
            projects = try JSONDecoder().decode([Project].self, from: data)
            projectPicker.removeAllItems()
            projectPicker.addItem(withTitle: L("native.project.choose", "Choose a project"))
            for project in projects {
                var title = project.name
                // NSPopUpButton removes existing items with the same title.
                while projectPicker.item(withTitle: title) != nil {
                    title += " (\(project.id.prefix(8)))"
                }
                projectPicker.addItem(withTitle: title)
            }
            if let id = currentProject?.id, let index = projects.firstIndex(where: { $0.id == id }) {
                projectPicker.selectItem(at: index + 1)
            }
            if projects.isEmpty { showStatus(L("native.project.empty", "No projects found.")) }
        } catch {
            showError(L("native.projects.failed", "Could not load projects. Try again."))
        }
    }

    @objc private func reloadProjects() {
        Task { await loadProjects() }
    }

    @objc private func projectSelected() {
        let index = projectPicker.indexOfSelectedItem - 1
        guard projects.indices.contains(index) else {
            restoreSelection()
            return
        }
        let project = projects[index]
        guard project.id != currentProject?.id else { return }
        restoreSelection()
        Task { await open(project) }
    }

    private func restoreSelection() {
        if let id = currentProject?.id, let index = projects.firstIndex(where: { $0.id == id }) {
            projectPicker.selectItem(at: index + 1)
        } else {
            projectPicker.selectItem(at: 0)
        }
    }

    private func open(_ project: Project) async {
        guard !isBusy, !editor.hasMarkedText() else { return }
        guard await save() else { return }
        guard !project.mainFile.isEmpty, project.mainFile.lowercased().hasSuffix(".tex") else {
            showError(L("native.project.noMain", "Choose a main LaTeX file for this project in Refract first."))
            return
        }
        isBusy = true
        updateControls()
        defer { isBusy = false; updateControls() }
        showStatus(L("native.loading", "Opening project…"))
        do {
            let data = try await request(projectPath(project, "file"), query: [URLQueryItem(name: "path", value: project.mainFile)])
            guard let source = String(data: data, encoding: .utf8) else { throw RequestError.invalidText }
            currentProject = project
            savedSource = source
            editor.setSource(source)
            output.string = ""
            pdfView.document = nil
            restoreSelection()
            showStatus(L("native.opened", "Project opened."))
            if let data = try? await request(projectPath(project, "pdf")), let document = PDFDocument(data: data) {
                pdfView.document = document
            }
        } catch {
            showError(L("native.open.failed", "Could not open the project. Try again."))
        }
    }

    /// Called only while the main actor owns the operation, serializing all writes.
    private func save() async -> Bool {
        guard let project = currentProject else { return true }
        guard !isBusy && !editor.hasMarkedText() else { return false }
        let source = editor.string
        guard !sameText(source, savedSource) else { return true }
        isBusy = true
        updateControls()
        defer { isBusy = false; updateControls() }
        showStatus(L("native.saving", "Saving…"))
        do {
            _ = try await request(projectPath(project, "file"), method: "PUT",
                                  query: [URLQueryItem(name: "path", value: project.mainFile)],
                                  body: Data(source.utf8))
            savedSource = source
            showStatus(L("native.saved", "Saved."))
            return true
        } catch {
            showError(L("native.save.failed", "Could not save. Your changes are still here; try Save again."))
            return false
        }
    }

    @objc private func savePressed() {
        Task { _ = await save() }
    }

    @objc private func showCompletions() {
        let source = editor.string
        let choices = editor.completions()
        guard !choices.isEmpty else { NSSound.beep(); return }
        let menu = NSMenu()
        for choice in choices {
            let item = NSMenuItem(title: choice.label, action: #selector(applyCompletion), keyEquivalent: "")
            item.target = self
            item.representedObject = (choice, source)
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: completionButton.bounds.height), in: completionButton)
    }

    @objc private func applyCompletion(_ item: NSMenuItem) {
        guard let (completion, source) = item.representedObject as? (LaTeXCompletion, String) else { return }
        view.window?.makeFirstResponder(editor)
        _ = editor.applyCompletion(completion, forSource: source)
    }

    @objc private func compilePressed() {
        Task { await compile() }
    }

    private func compile() async {
        guard !isBusy, let project = currentProject, await save() else { return }
        isBusy = true
        updateControls()
        defer { isBusy = false; updateControls() }
        showStatus(L("native.compiling", "Compiling…"))
        do {
            let data = try await request(projectPath(project, "compile"), method: "POST", timeout: 300)
            let result = try JSONDecoder().decode(CompileResult.self, from: data)
            let problems = (result.problems ?? []).map { problem in
                let location = [problem.file, problem.line.map(String.init)]
                    .compactMap { $0 }.joined(separator: ":")
                let prefix = location.isEmpty ? problem.severity : "\(location): \(problem.severity)"
                return "\(prefix): \(problem.message)"
            }.joined(separator: "\n")
            output.string = [problems, result.output].filter { !$0.isEmpty }.joined(separator: "\n\n")
            if let pdf = result.pdf, !pdf.isEmpty {
                let data = try await request(projectPath(project, "pdf"))
                guard let document = PDFDocument(data: data) else { throw RequestError.invalidResponse }
                pdfView.document = document
            }
            showStatus(result.ok
                ? L("native.compile.done", "Compilation finished.")
                : L("native.compile.errors", "Compilation finished with errors."))
        } catch {
            showError(L("native.compile.failed", "Could not compile. Your text is still available."))
        }
    }
}
#endif
