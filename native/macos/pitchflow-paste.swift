import ApplicationServices
import Carbon
import Cocoa
import CoreGraphics
import Foundation

// MARK: - Output Models

private struct RectOutput: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    init(_ rect: CGRect) {
        self.x = Double(rect.origin.x)
        self.y = Double(rect.origin.y)
        self.width = Double(rect.size.width)
        self.height = Double(rect.size.height)
    }
}

private struct AppOutput: Encodable {
    let bundleId: String
    let name: String
    let pid: Int
}

private struct ContextOutput: Encodable {
    let ok: Bool
    let accessibility: Bool
    let app: AppOutput
    let windowTitle: String?
    let windowFrame: RectOutput?
    let caret: RectOutput?
    let caretSource: String
    let isEditable: Bool
    let isSecureField: Bool
    let nearbyText: String?

    enum CodingKeys: String, CodingKey {
        case ok
        case accessibility
        case app
        case windowTitle
        case windowFrame
        case caret
        case caretSource
        case isEditable
        case isSecureField
        case nearbyText
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(ok, forKey: .ok)
        try container.encode(accessibility, forKey: .accessibility)
        try container.encode(app, forKey: .app)
        try container.encode(windowTitle, forKey: .windowTitle)
        try container.encode(windowFrame, forKey: .windowFrame)
        try container.encode(caret, forKey: .caret)
        try container.encode(caretSource, forKey: .caretSource)
        try container.encode(isEditable, forKey: .isEditable)
        try container.encode(isSecureField, forKey: .isSecureField)
        try container.encode(nearbyText, forKey: .nearbyText)
    }
}

private struct InjectNoneOutput: Encodable {
    let ok: Bool
    let method: String
    let chars: Int
}

private struct InjectFallbackOutput: Encodable {
    let ok: Bool
    let method: String
    let chars: Int
    let reason: String
}

private struct InjectSuccessOutput: Encodable {
    let ok: Bool
    let method: String
    let chars: Int
    let restoredClipboard: Bool
}

private struct RollbackSuccessOutput: Encodable {
    let ok: Bool
    let deleted: Int
}

private struct RollbackDeniedOutput: Encodable {
    let ok: Bool
    let deleted: Int
    let reason: String
}

private struct ErrorOutput: Encodable {
    let ok: Bool
    let error: String
}

// MARK: - JSON Emission

private func emitJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
    do {
        let data = try encoder.encode(value)
        if let line = String(data: data, encoding: .utf8) {
            fputs(line + "\n", stdout)
            fflush(stdout)
        }
    } catch {
        fputs("{\"ok\":false,\"error\":\"json_encode_failed\"}\n", stdout)
        fflush(stdout)
    }
}

// MARK: - App Classification Lists

private let electronAndChromiumBundleIds: Set<String> = [
    "com.microsoft.VSCode",
    "com.todesktop.230313mzl4w4u92",
    "com.tinyspeck.slackmacgap",
    "notion.id",
    "net.whatsapp.WhatsApp",
    "com.hnc.Discord",
    "com.linear",
    "md.obsidian",
    "com.figma.Desktop",
    "com.brave.Browser",
    "com.google.Chrome",
    "company.thebrowser.Browser"
]

private let terminalAndIdeDenylist: Set<String> = [
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "net.kovidgoyal.kitty",
    "com.mitchellh.ghostty",
    "org.alacritty",
    "dev.warp.Warp-Stable",
    "com.github.wez.wezterm",
    "org.vim.MacVim"
]

private let alwaysEditableRoles: Set<String> = [
    "AXTextField",
    "AXTextArea",
    "AXComboBox",
    "AXSearchField",
    "AXSecureTextField"
]

private let potentialEditableRoles: Set<String> = [
    "AXWebArea",
    "AXTextGroup"
]

private func isElectronOrChromiumApp(_ bundleId: String) -> Bool {
    if electronAndChromiumBundleIds.contains(bundleId) {
        return true
    }
    return bundleId.hasPrefix("com.electron.")
}

private func isTerminalOrIdeDenylisted(_ bundleId: String) -> Bool {
    if terminalAndIdeDenylist.contains(bundleId) {
        return true
    }
    return bundleId.hasPrefix("com.jetbrains.")
}

// MARK: - Accessibility Helpers

private func cfToAXUIElement(_ ref: CFTypeRef) -> AXUIElement? {
    guard CFGetTypeID(ref) == AXUIElementGetTypeID() else {
        return nil
    }
    return unsafeBitCast(ref, to: AXUIElement.self)
}

private func cfToAXValue(_ ref: CFTypeRef) -> AXValue? {
    guard CFGetTypeID(ref) == AXValueGetTypeID() else {
        return nil
    }
    return unsafeBitCast(ref, to: AXValue.self)
}

private func axCopyAttribute(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
    guard status == .success else {
        return nil
    }
    return value
}

private func axCopyParameterizedAttribute(
    _ element: AXUIElement,
    _ attribute: String,
    parameter: CFTypeRef
) -> CFTypeRef? {
    var value: CFTypeRef?
    let status = AXUIElementCopyParameterizedAttributeValue(
        element,
        attribute as CFString,
        parameter,
        &value
    )
    guard status == .success else {
        return nil
    }
    return value
}

private func axElementAttribute(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
    guard let ref = axCopyAttribute(element, attribute) else {
        return nil
    }
    return cfToAXUIElement(ref)
}

private func axStringAttribute(_ element: AXUIElement, _ attribute: String) -> String? {
    guard let ref = axCopyAttribute(element, attribute) else {
        return nil
    }
    return ref as? String
}

private func axBoolAttribute(_ element: AXUIElement, _ attribute: String) -> Bool? {
    guard let ref = axCopyAttribute(element, attribute) else {
        return nil
    }
    if CFGetTypeID(ref) == CFBooleanGetTypeID() {
        let cfBool = unsafeBitCast(ref, to: CFBoolean.self)
        return CFBooleanGetValue(cfBool)
    }
    if let number = ref as? NSNumber {
        return number.boolValue
    }
    return nil
}

private func axIntAttribute(_ element: AXUIElement, _ attribute: String) -> Int? {
    guard let ref = axCopyAttribute(element, attribute) else {
        return nil
    }
    if let number = ref as? NSNumber {
        return number.intValue
    }
    return nil
}

private func axIsAttributeSettable(_ element: AXUIElement, _ attribute: String) -> Bool {
    var settable: DarwinBoolean = false
    let status = AXUIElementIsAttributeSettable(element, attribute as CFString, &settable)
    return status == .success && settable.boolValue
}

private func axPointAttribute(_ element: AXUIElement, _ attribute: String) -> CGPoint? {
    guard let ref = axCopyAttribute(element, attribute),
          let axVal = cfToAXValue(ref),
          AXValueGetType(axVal) == .cgPoint else {
        return nil
    }
    var point = CGPoint.zero
    guard AXValueGetValue(axVal, .cgPoint, &point),
          point.x.isFinite,
          point.y.isFinite else {
        return nil
    }
    return point
}

private func axSizeAttribute(_ element: AXUIElement, _ attribute: String) -> CGSize? {
    guard let ref = axCopyAttribute(element, attribute),
          let axVal = cfToAXValue(ref),
          AXValueGetType(axVal) == .cgSize else {
        return nil
    }
    var size = CGSize.zero
    guard AXValueGetValue(axVal, .cgSize, &size),
          size.width.isFinite,
          size.height.isFinite else {
        return nil
    }
    return size
}

private func axRectFromValue(_ ref: CFTypeRef) -> CGRect? {
    guard let axVal = cfToAXValue(ref),
          AXValueGetType(axVal) == .cgRect else {
        return nil
    }
    var rect = CGRect.zero
    guard AXValueGetValue(axVal, .cgRect, &rect),
          rect.origin.x.isFinite,
          rect.origin.y.isFinite,
          rect.size.width.isFinite,
          rect.size.height.isFinite else {
        return nil
    }
    return rect
}

private func axFrame(_ element: AXUIElement) -> CGRect? {
    guard let pos = axPointAttribute(element, kAXPositionAttribute),
          let size = axSizeAttribute(element, kAXSizeAttribute),
          size.width > 0,
          size.height > 0 else {
        return nil
    }
    return CGRect(origin: pos, size: size)
}

private func axSelectedTextRange(_ element: AXUIElement) -> (AXValue, CFRange)? {
    guard let ref = axCopyAttribute(element, kAXSelectedTextRangeAttribute),
          let axVal = cfToAXValue(ref),
          AXValueGetType(axVal) == .cfRange else {
        return nil
    }
    var range = CFRange(location: 0, length: 0)
    guard AXValueGetValue(axVal, .cfRange, &range) else {
        return nil
    }
    return (axVal, range)
}

private func cgWindowFallback(for pid: pid_t) -> (title: String?, frame: CGRect?) {
    guard pid > 0 else {
        return (nil, nil)
    }
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let windowList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
        return (nil, nil)
    }

    var fallbackResult: (title: String?, frame: CGRect?)? = nil

    for info in windowList {
        guard let ownerPid = info[kCGWindowOwnerPID as String] as? Int32,
              ownerPid == pid else {
            continue
        }
        let layer = (info[kCGWindowLayer as String] as? Int) ?? -1
        if layer != 0 {
            continue
        }
        if let alpha = info[kCGWindowAlpha as String] as? Double, alpha <= 0.0 {
            continue
        }

        var frame: CGRect? = nil
        if let boundsObj = info[kCGWindowBounds as String] {
            let boundsCF = boundsObj as AnyObject
            if CFGetTypeID(boundsCF) == CFDictionaryGetTypeID() {
                let boundsDict = unsafeBitCast(boundsCF, to: CFDictionary.self)
                if let rect = CGRect(dictionaryRepresentation: boundsDict),
                   rect.origin.x.isFinite,
                   rect.origin.y.isFinite,
                   rect.size.width.isFinite,
                   rect.size.height.isFinite,
                   rect.size.width > 0,
                   rect.size.height > 0 {
                    frame = rect
                }
            }
        }

        let rawTitle = info[kCGWindowName as String] as? String
        let title: String?
        if let rawTitle = rawTitle, !rawTitle.isEmpty {
            title = rawTitle
        } else {
            title = nil
        }

        if let rect = frame, rect.size.width >= 100 && rect.size.height >= 100 {
            return (title, rect)
        }
        if fallbackResult == nil && (frame != nil || title != nil) {
            fallbackResult = (title, frame)
        }
    }

    return fallbackResult ?? (nil, nil)
}

// MARK: - Subcommand: context

private func resolveFocusedElement(appElement: AXUIElement, expectedPid: pid_t) -> AXUIElement? {
    if let focused = axElementAttribute(appElement, kAXFocusedUIElementAttribute) {
        return focused
    }
    let systemWide = AXUIElementCreateSystemWide()
    if let focused = axElementAttribute(systemWide, kAXFocusedUIElementAttribute) {
        var elementPid: pid_t = 0
        if AXUIElementGetPid(focused, &elementPid) == .success && elementPid == expectedPid {
            return focused
        }
    }
    return nil
}

private func detectEditable(element: AXUIElement, role: String?, subrole: String?) -> (isEditable: Bool, isSecureField: Bool) {
    let isSecure = (role == "AXSecureTextField" || subrole == "AXSecureTextField")
    if isSecure {
        return (true, true)
    }
    if let role = role, alwaysEditableRoles.contains(role) {
        return (true, false)
    }
    if axBoolAttribute(element, "AXEditable") == true {
        return (true, false)
    }
    if axIsAttributeSettable(element, kAXValueAttribute) {
        return (true, false)
    }
    if axIsAttributeSettable(element, kAXSelectedTextAttribute) {
        return (true, false)
    }
    if let role = role, potentialEditableRoles.contains(role) {
        if axIsAttributeSettable(element, kAXSelectedTextRangeAttribute)
            || axIsAttributeSettable(element, "AXSelectedTextMarkerRange") {
            return (true, false)
        }
    }
    return (false, false)
}

private func resolveCaret(
    element: AXUIElement,
    isEditable: Bool,
    selectedRangeInfo: (AXValue, CFRange)?
) -> (CGRect?, String) {
    // Tier 1: AXSelectedTextRange -> AXBoundsForRange
    if let (rangeVal, range) = selectedRangeInfo {
        if let boundsRef = axCopyParameterizedAttribute(
            element,
            kAXBoundsForRangeParameterizedAttribute,
            parameter: rangeVal
        ),
           let rect = axRectFromValue(boundsRef),
           rect.size.height > 0 {
            return (rect, "range")
        }

        // Zero-length caret fallback using previous character (location - 1, length: 1)
        if range.length == 0 && range.location > 0 {
            var prevRange = CFRange(location: range.location - 1, length: 1)
            if let prevRangeVal = AXValueCreate(.cfRange, &prevRange),
               let prevBoundsRef = axCopyParameterizedAttribute(
                   element,
                   kAXBoundsForRangeParameterizedAttribute,
                   parameter: prevRangeVal
               ),
               let prevRect = axRectFromValue(prevBoundsRef),
               prevRect.size.height > 0 {
                let caretRect = CGRect(
                    x: prevRect.origin.x + prevRect.size.width,
                    y: prevRect.origin.y,
                    width: 1,
                    height: prevRect.size.height
                )
                return (caretRect, "range")
            }
        }
    }

    // Tier 2: AXSelectedTextMarkerRange -> AXBoundsForTextMarkerRange (Chromium/WebKit)
    if let markerRangeRef = axCopyAttribute(element, "AXSelectedTextMarkerRange"),
       let boundsRef = axCopyParameterizedAttribute(
           element,
           "AXBoundsForTextMarkerRange",
           parameter: markerRangeRef
       ),
       let rect = axRectFromValue(boundsRef),
       rect.size.height > 0 {
        return (rect, "marker")
    }

    // Tier 3: Focused editable element frame
    if isEditable, let frame = axFrame(element) {
        return (frame, "element")
    }

    return (nil, "none")
}

private func extractNearbyText(
    element: AXUIElement,
    isEditable: Bool,
    isSecureField: Bool,
    role: String?,
    subrole: String?,
    selectedRangeInfo: (AXValue, CFRange)?
) -> String? {
    guard isEditable,
          !isSecureField,
          role != "AXSecureTextField",
          subrole != "AXSecureTextField" else {
        return nil
    }

    let maxChars = 300

    // Fast path: AXStringForRange avoids copying large buffers from IDEs/editors
    if let totalChars = axIntAttribute(element, kAXNumberOfCharactersAttribute), totalChars > 0 {
        let start: Int
        let length: Int
        if let (_, range) = selectedRangeInfo {
            let center = max(0, min(totalChars, range.location))
            var candidateStart = max(0, center - (maxChars / 2))
            if candidateStart + maxChars > totalChars {
                candidateStart = max(0, totalChars - maxChars)
            }
            start = candidateStart
            length = min(maxChars, totalChars - start)
        } else {
            start = max(0, totalChars - maxChars)
            length = totalChars - start
        }

        if length > 0 {
            var sliceRange = CFRange(location: start, length: length)
            if let rangeVal = AXValueCreate(.cfRange, &sliceRange),
               let strRef = axCopyParameterizedAttribute(
                   element,
                   kAXStringForRangeParameterizedAttribute,
                   parameter: rangeVal
               ),
               let str = strRef as? String,
               !str.isEmpty {
                return str
            }
        }
    }

    // Fallback: AXValue string sliced around AXSelectedTextRange (or tail 300 chars)
    guard let value = axStringAttribute(element, kAXValueAttribute), !value.isEmpty else {
        return nil
    }

    let nsValue = value as NSString
    let totalLen = nsValue.length
    if totalLen <= maxChars {
        return value
    }

    let start: Int
    let length: Int
    if let (_, range) = selectedRangeInfo {
        let center = max(0, min(totalLen, range.location))
        var candidateStart = max(0, center - (maxChars / 2))
        if candidateStart + maxChars > totalLen {
            candidateStart = max(0, totalLen - maxChars)
        }
        start = candidateStart
        length = min(maxChars, totalLen - start)
    } else {
        start = max(0, totalLen - maxChars)
        length = totalLen - start
    }

    let requested = NSRange(location: start, length: length)
    let safeRange = nsValue.rangeOfComposedCharacterSequences(for: requested)
    let slice = nsValue.substring(with: safeRange)
    return slice.isEmpty ? nil : slice
}

private func runContext(args: [String]) -> Int32 {
    var wakeElectron = false
    for arg in args {
        if arg == "--wake-electron" {
            wakeElectron = true
        } else {
            emitJSON(ErrorOutput(ok: false, error: "unknown_argument:\(arg)"))
            return 2
        }
    }

    let trusted = AXIsProcessTrusted()
    let frontApp = NSWorkspace.shared.frontmostApplication
    let bundleId = frontApp?.bundleIdentifier ?? ""
    let appName = frontApp?.localizedName ?? ""
    let pid = frontApp?.processIdentifier ?? 0

    var windowTitle: String? = nil
    var windowFrame: CGRect? = nil
    var caretRect: CGRect? = nil
    var caretSource = "none"
    var isEditable = false
    var isSecureField = false
    var nearbyText: String? = nil

    if trusted && pid > 0 {
        let appElement = AXUIElementCreateApplication(pid)

        if wakeElectron && isElectronOrChromiumApp(bundleId) {
            _ = AXUIElementSetAttributeValue(
                appElement,
                "AXManualAccessibility" as CFString,
                kCFBooleanTrue
            )
        }

        let focusedWindow = axElementAttribute(appElement, kAXFocusedWindowAttribute)
            ?? axElementAttribute(appElement, kAXMainWindowAttribute)

        if let focusedWindow = focusedWindow {
            if let title = axStringAttribute(focusedWindow, kAXTitleAttribute), !title.isEmpty {
                windowTitle = title
            }
            windowFrame = axFrame(focusedWindow)
        }

        if let focusedElement = resolveFocusedElement(appElement: appElement, expectedPid: pid) {
            let role = axStringAttribute(focusedElement, kAXRoleAttribute)
            let subrole = axStringAttribute(focusedElement, kAXSubroleAttribute)
            let editability = detectEditable(element: focusedElement, role: role, subrole: subrole)
            isEditable = editability.isEditable
            isSecureField = editability.isSecureField

            let selectedRangeInfo = axSelectedTextRange(focusedElement)
            let resolvedCaret = resolveCaret(
                element: focusedElement,
                isEditable: isEditable,
                selectedRangeInfo: selectedRangeInfo
            )
            caretRect = resolvedCaret.0
            caretSource = resolvedCaret.1

            nearbyText = extractNearbyText(
                element: focusedElement,
                isEditable: isEditable,
                isSecureField: isSecureField,
                role: role,
                subrole: subrole,
                selectedRangeInfo: selectedRangeInfo
            )
        }
    }

    if windowTitle == nil || windowFrame == nil {
        let fallback = cgWindowFallback(for: pid)
        if windowTitle == nil {
            windowTitle = fallback.title
        }
        if windowFrame == nil {
            windowFrame = fallback.frame
        }
    }

    let output = ContextOutput(
        ok: true,
        accessibility: trusted,
        app: AppOutput(bundleId: bundleId, name: appName, pid: Int(pid)),
        windowTitle: windowTitle,
        windowFrame: windowFrame.map { RectOutput($0) },
        caret: caretRect.map { RectOutput($0) },
        caretSource: caretSource,
        isEditable: isEditable,
        isSecureField: isSecureField,
        nearbyText: nearbyText
    )
    emitJSON(output)
    return 0
}

// MARK: - Keyboard Layout Helper

private func findVirtualKeyCode(for targetChar: UniChar, in inputSource: TISInputSource) -> CGKeyCode? {
    guard let rawPtr = TISGetInputSourceProperty(inputSource, kTISPropertyUnicodeKeyLayoutData) else {
        return nil
    }
    let cfData = Unmanaged<CFData>.fromOpaque(rawPtr).takeUnretainedValue()
    guard let bytePtr = CFDataGetBytePtr(cfData) else {
        return nil
    }
    let layoutPtr = UnsafeRawPointer(bytePtr).assumingMemoryBound(to: UCKeyboardLayout.self)
    let kbdType = UInt32(LMGetKbdType())

    for keyCode: UInt16 in 0..<128 {
        var deadKeyState: UInt32 = 0
        var chars = [UniChar](repeating: 0, count: 4)
        var actualLength: Int = 0
        let status = UCKeyTranslate(
            layoutPtr,
            keyCode,
            UInt16(kUCKeyActionDisplay),
            0,
            kbdType,
            OptionBits(kUCKeyTranslateNoDeadKeysBit),
            &deadKeyState,
            chars.count,
            &actualLength,
            &chars
        )
        if status == noErr && actualLength == 1 {
            let ch = chars[0]
            if ch == targetChar || (targetChar == 0x76 && ch == 0x56) {
                return CGKeyCode(keyCode)
            }
        }
    }
    return nil
}

private func resolvePasteKeyCode() -> CGKeyCode {
    let targetV: UniChar = 0x76 // ASCII 'v'
    if let current = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
       let code = findVirtualKeyCode(for: targetV, in: current) {
        return code
    }
    if let asciiCapable = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
       let code = findVirtualKeyCode(for: targetV, in: asciiCapable) {
        return code
    }
    return CGKeyCode(kVK_ANSI_V)
}

// MARK: - Clipboard Helpers

private let transientPasteboardType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
private let autoGeneratedPasteboardType = NSPasteboard.PasteboardType("org.nspasteboard.AutoGeneratedType")
private let maxClipboardSnapshotBytes = 64 * 1024 * 1024

private struct ClipboardItemSnapshot {
    let representations: [(NSPasteboard.PasteboardType, Data)]
}

private func snapshotPasteboard(_ pb: NSPasteboard) -> (items: [ClipboardItemSnapshot], overflowed: Bool) {
    guard let pbItems = pb.pasteboardItems else {
        return ([], false)
    }
    var snapshots: [ClipboardItemSnapshot] = []
    var totalBytes = 0

    for item in pbItems {
        var reps: [(NSPasteboard.PasteboardType, Data)] = []
        for type in item.types {
            if let data = item.data(forType: type) {
                totalBytes += data.count
                if totalBytes > maxClipboardSnapshotBytes {
                    return ([], true)
                }
                reps.append((type, data))
            }
        }
        if !reps.isEmpty {
            snapshots.append(ClipboardItemSnapshot(representations: reps))
        }
    }

    return (snapshots, false)
}

private func writeTransientStringToPasteboard(
    _ pb: NSPasteboard,
    text: String,
    includeAutoGenerated: Bool
) {
    _ = pb.prepareForNewContents(with: .currentHostOnly)
    let item = NSPasteboardItem()
    item.setString(text, forType: .string)
    item.setData(Data(), forType: transientPasteboardType)
    if includeAutoGenerated {
        item.setData(Data(), forType: autoGeneratedPasteboardType)
    }
    _ = pb.writeObjects([item])
}

private func restorePasteboard(_ pb: NSPasteboard, snapshots: [ClipboardItemSnapshot]) -> Bool {
    _ = pb.prepareForNewContents(with: .currentHostOnly)
    if snapshots.isEmpty {
        return true
    }

    var restoredItems: [NSPasteboardItem] = []
    for (index, snapshot) in snapshots.enumerated() {
        let item = NSPasteboardItem()
        for (type, data) in snapshot.representations {
            item.setData(data, forType: type)
        }
        if index == 0 {
            item.setData(Data(), forType: transientPasteboardType)
        }
        restoredItems.append(item)
    }
    return pb.writeObjects(restoredItems)
}

// MARK: - Subcommand: inject

private func injectViaPaste(
    text: String,
    frontBundleId: String,
    restoreDelayMs: Int,
    onPasted: (_ willRestoreClipboard: Bool) -> Void
) -> Bool {
    let pb = NSPasteboard.general
    let snapshot = snapshotPasteboard(pb)

    writeTransientStringToPasteboard(pb, text: text, includeAutoGenerated: true)
    let injectedChangeCount = pb.changeCount
    // Allow pboard to commit the new item before the frontmost app reads it on Cmd+V.
    usleep(15_000)

    let vKeyCode = resolvePasteKeyCode()
    let cmdKeyCode = CGKeyCode(kVK_Command)
    // Use .privateState so physically releasing Option/Fn modifiers never leak into Cmd+V.
    if let src = CGEventSource(stateID: .privateState),
       let cmdDown = CGEvent(keyboardEventSource: src, virtualKey: cmdKeyCode, keyDown: true),
       let keyDown = CGEvent(keyboardEventSource: src, virtualKey: vKeyCode, keyDown: true),
       let keyUp = CGEvent(keyboardEventSource: src, virtualKey: vKeyCode, keyDown: false),
       let cmdUp = CGEvent(keyboardEventSource: src, virtualKey: cmdKeyCode, keyDown: false) {
        cmdDown.flags = .maskCommand
        keyDown.flags = .maskCommand
        keyUp.flags = .maskCommand
        cmdUp.flags = []

        cmdDown.post(tap: .cghidEventTap)
        usleep(4_000)
        keyDown.post(tap: .cghidEventTap)
        usleep(12_000)
        keyUp.post(tap: .cghidEventTap)
        usleep(4_000)
        cmdUp.post(tap: .cghidEventTap)
    }

    // Signal completion immediately after Cmd+V so the caller does not wait on clipboard restore.
    onPasted(!snapshot.overflowed)

    let effectiveDelayMs: Int
    if isElectronOrChromiumApp(frontBundleId) {
        effectiveDelayMs = max(restoreDelayMs, 350)
    } else {
        effectiveDelayMs = restoreDelayMs
    }
    if effectiveDelayMs > 0 {
        usleep(UInt32(effectiveDelayMs) * 1000)
    }

    if !snapshot.overflowed && pb.changeCount == injectedChangeCount {
        return restorePasteboard(pb, snapshots: snapshot.items)
    }
    return false
}

private func injectViaType(text: String, keyDelayUs: Int) {
    guard let src = CGEventSource(stateID: .privateState) else {
        return
    }
    let maxUnitsPerEvent = 20

    for ch in text {
        let utf16Units = Array(String(ch).utf16)
        var offset = 0
        while offset < utf16Units.count {
            let end = min(offset + maxUnitsPerEvent, utf16Units.count)
            let chunk = Array(utf16Units[offset..<end])
            offset = end

            if let keyDown = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true),
               let keyUp = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false) {
                keyDown.flags = []
                keyUp.flags = []
                keyDown.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
                // NEVER call keyboardSetUnicodeString on keyUp (avoids duplicate chars in Chromium/Electron)
                keyDown.post(tap: .cghidEventTap)
                keyUp.post(tap: .cghidEventTap)
            }

            if keyDelayUs > 0 {
                usleep(UInt32(keyDelayUs))
            }
        }
    }
}

private func runInject(args: [String]) -> Int32 {
    var mode = "auto"
    var restoreDelayMs = 280
    var typeThreshold = 120
    var keyDelayUs = 1500

    var idx = 0
    while idx < args.count {
        let arg = args[idx]
        if arg == "--mode" {
            guard idx + 1 < args.count else {
                emitJSON(ErrorOutput(ok: false, error: "missing_value_for_mode"))
                return 2
            }
            mode = args[idx + 1]
            idx += 2
        } else if arg.hasPrefix("--mode=") {
            mode = String(arg.dropFirst("--mode=".count))
            idx += 1
        } else if arg == "--restore-delay-ms" {
            guard idx + 1 < args.count, let val = Int(args[idx + 1]), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_restore_delay_ms"))
                return 2
            }
            restoreDelayMs = val
            idx += 2
        } else if arg.hasPrefix("--restore-delay-ms=") {
            let raw = String(arg.dropFirst("--restore-delay-ms=".count))
            guard let val = Int(raw), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_restore_delay_ms"))
                return 2
            }
            restoreDelayMs = val
            idx += 1
        } else if arg == "--type-threshold" {
            guard idx + 1 < args.count, let val = Int(args[idx + 1]), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_type_threshold"))
                return 2
            }
            typeThreshold = val
            idx += 2
        } else if arg.hasPrefix("--type-threshold=") {
            let raw = String(arg.dropFirst("--type-threshold=".count))
            guard let val = Int(raw), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_type_threshold"))
                return 2
            }
            typeThreshold = val
            idx += 1
        } else if arg == "--key-delay-us" {
            guard idx + 1 < args.count, let val = Int(args[idx + 1]), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_key_delay_us"))
                return 2
            }
            keyDelayUs = val
            idx += 2
        } else if arg.hasPrefix("--key-delay-us=") {
            let raw = String(arg.dropFirst("--key-delay-us=".count))
            guard let val = Int(raw), val >= 0 else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_key_delay_us"))
                return 2
            }
            keyDelayUs = val
            idx += 1
        } else {
            emitJSON(ErrorOutput(ok: false, error: "unknown_argument:\(arg)"))
            return 2
        }
    }

    if mode != "auto" && mode != "paste" && mode != "type" {
        emitJSON(ErrorOutput(ok: false, error: "invalid_mode:\(mode)"))
        return 2
    }

    let stdinData = FileHandle.standardInput.readDataToEndOfFile()
    let text = String(data: stdinData, encoding: .utf8) ?? String(decoding: stdinData, as: UTF8.self)
    if text.isEmpty {
        emitJSON(InjectNoneOutput(ok: true, method: "none", chars: 0))
        return 0
    }

    if !AXIsProcessTrusted() {
        writeTransientStringToPasteboard(NSPasteboard.general, text: text, includeAutoGenerated: false)
        emitJSON(InjectFallbackOutput(
            ok: false,
            method: "clipboard_fallback",
            chars: text.count,
            reason: "accessibility_denied"
        ))
        return 0
    }

    let frontBundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
    // Keep --type-threshold accepted for CLI compatibility, while defaulting "auto"
    // to instant clipboard-preserving paste (reliable across browsers, Electron, and native apps).
    _ = typeThreshold
    let chosenMethod = mode == "auto" ? "paste" : mode

    if chosenMethod == "type" {
        injectViaType(text: text, keyDelayUs: keyDelayUs)
        emitJSON(InjectSuccessOutput(
            ok: true,
            method: "type",
            chars: text.count,
            restoredClipboard: false
        ))
        return 0
    } else {
        _ = injectViaPaste(
            text: text,
            frontBundleId: frontBundleId,
            restoreDelayMs: restoreDelayMs,
            onPasted: { willRestore in
                emitJSON(InjectSuccessOutput(
                    ok: true,
                    method: "paste",
                    chars: text.count,
                    restoredClipboard: willRestore
                ))
            }
        )
        return 0
    }
}

// MARK: - Subcommand: rollback

private func runRollback(args: [String]) -> Int32 {
    var count: Int? = nil
    var idx = 0
    while idx < args.count {
        let arg = args[idx]
        if arg == "--count" {
            guard idx + 1 < args.count, let val = Int(args[idx + 1]) else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_count"))
                return 2
            }
            count = val
            idx += 2
        } else if arg.hasPrefix("--count=") {
            let raw = String(arg.dropFirst("--count=".count))
            guard let val = Int(raw) else {
                emitJSON(ErrorOutput(ok: false, error: "invalid_count"))
                return 2
            }
            count = val
            idx += 1
        } else {
            emitJSON(ErrorOutput(ok: false, error: "unknown_argument:\(arg)"))
            return 2
        }
    }

    guard let validCount = count, validCount >= 1, validCount <= 250 else {
        emitJSON(ErrorOutput(ok: false, error: "count_out_of_range"))
        return 2
    }

    if !AXIsProcessTrusted() {
        emitJSON(RollbackDeniedOutput(ok: false, deleted: 0, reason: "accessibility_denied"))
        return 0
    }

    guard let src = CGEventSource(stateID: .privateState) else {
        emitJSON(RollbackDeniedOutput(ok: false, deleted: 0, reason: "event_source_unavailable"))
        return 0
    }

    let deleteKeyCode = CGKeyCode(kVK_Delete)
    for _ in 0..<validCount {
        if let keyDown = CGEvent(keyboardEventSource: src, virtualKey: deleteKeyCode, keyDown: true),
           let keyUp = CGEvent(keyboardEventSource: src, virtualKey: deleteKeyCode, keyDown: false) {
            keyDown.flags = []
            keyUp.flags = []
            keyDown.post(tap: .cghidEventTap)
            keyUp.post(tap: .cghidEventTap)
        }
        usleep(1500)
    }

    emitJSON(RollbackSuccessOutput(ok: true, deleted: validCount))
    return 0
}

// MARK: - Entry Point

private func main() -> Int32 {
    setbuf(stdout, nil)

    let args = CommandLine.arguments
    guard args.count >= 2 else {
        emitJSON(ErrorOutput(ok: false, error: "missing_subcommand"))
        return 2
    }

    let subcommand = args[1]
    let rest = Array(args.dropFirst(2))

    switch subcommand {
    case "context":
        return runContext(args: rest)
    case "inject":
        return runInject(args: rest)
    case "rollback":
        return runRollback(args: rest)
    default:
        emitJSON(ErrorOutput(ok: false, error: "unknown_subcommand:\(subcommand)"))
        return 2
    }
}

exit(main())
