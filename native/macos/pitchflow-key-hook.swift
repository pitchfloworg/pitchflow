import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

// MARK: - Constants

private let kKeyCodeFn: Int64 = 63
private let kKeyCodeGlobe: Int64 = 179
private let kKeyCodeRightOption: Int64 = 61
private let kKeyCodeRightCommand: Int64 = 54
private let kKeyCodeSpace: Int64 = 49
private let kKeyCodeEscape: Int64 = 53

private let kDeviceRightAltMask: UInt64 = 0x00000040
private let kDeviceLeftAltMask: UInt64 = 0x00000020
private let kDeviceRightCmdMask: UInt64 = 0x00000010
private let kDeviceLeftCmdMask: UInt64 = 0x00000008
private let kPitchFlowSyntheticEventTag: Int64 = 0x50465053

// MARK: - Types

private enum HotkeyId: String {
    case fn = "fn"
    case rightOption = "right_option"
    case rightCommand = "right_command"
    case optionSpace = "option_space"

    var isModifierOnly: Bool {
        switch self {
        case .fn, .rightOption, .rightCommand:
            return true
        case .optionSpace:
            return false
        }
    }

    func matchesModifierKeyCode(_ keyCode: Int64) -> Bool {
        switch self {
        case .fn:
            return keyCode == kKeyCodeFn || keyCode == kKeyCodeGlobe || keyCode == 0
        case .rightOption:
            return keyCode == kKeyCodeRightOption
        case .rightCommand:
            return keyCode == kKeyCodeRightCommand
        case .optionSpace:
            return false
        }
    }
}

private struct ReadyEvent: Encodable {
    let event: String = "ready"
    let hotkey: String
    let ts: Int64
}

private struct PermissionsEvent: Encodable {
    let event: String
    let accessibility: Bool
    let inputMonitoring: Bool
    let ts: Int64
}

private struct HotkeyDownEvent: Encodable {
    let event: String = "hotkey_down"
    let hotkey: String
    let ts: Int64
}

private struct HotkeyUpEvent: Encodable {
    let event: String = "hotkey_up"
    let hotkey: String
    let durationMs: Int64
    let ts: Int64
}

private struct HotkeyCancelEvent: Encodable {
    let event: String = "hotkey_cancel"
    let reason: String
    let ts: Int64
}

private struct HandsFreeToggleEvent: Encodable {
    let event: String = "handsfree_toggle"
    let active: Bool
    let hotkey: String
    let ts: Int64
}

private struct CancelEvent: Encodable {
    let event: String = "cancel"
    let reason: String
    let ts: Int64
}

private struct TapReenabledEvent: Encodable {
    let event: String = "tap_reenabled"
    let tap: String
    let ts: Int64
}

private struct StdinCommand: Decodable {
    let cmd: String
    let hotkey: String?
    let doubleTapHandsFree: Bool?
    let swallowTrigger: Bool?
    let swallowTriggerKey: Bool?
    let tapMaxMs: Int64?
    let doubleTapGapMs: Int64?
    let isRecording: Bool?
    let handsFree: Bool?
    let clearHandsFree: Bool?
}

// MARK: - Helpers

private let stdoutLock = NSLock()
private let jsonEncoder = JSONEncoder()

private func nowEpochMs() -> Int64 {
    return Int64(Date().timeIntervalSince1970 * 1000.0)
}

private func nowMonotonicMs() -> Int64 {
    return Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000)
}

private func emit<T: Encodable>(_ payload: T) {
    stdoutLock.lock()
    defer { stdoutLock.unlock() }
    do {
        let data = try jsonEncoder.encode(payload)
        if let line = String(data: data, encoding: .utf8) {
            fputs(line + "\n", stdout)
            fflush(stdout)
        }
    } catch {
        // Ignore encoding failures on fatal path
    }
}

private func isAccessibilityTrusted(prompt: Bool = false) -> Bool {
    if !prompt {
        return AXIsProcessTrusted()
    }
    let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    let options = [key: true] as CFDictionary
    return AXIsProcessTrustedWithOptions(options)
}

private func isInputMonitoringTrusted() -> Bool {
    return CGPreflightListenEventAccess()
}

private func isModifierTriggerActive(flags: CGEventFlags, hotkey: HotkeyId) -> Bool {
    switch hotkey {
    case .fn:
        return flags.contains(.maskSecondaryFn)
    case .rightOption:
        if (flags.rawValue & kDeviceRightAltMask) != 0 {
            return true
        }
        // Fallback for non-Apple keyboards that omit device-dependent side masks.
        return flags.contains(.maskAlternate) && (flags.rawValue & kDeviceLeftAltMask) == 0
    case .rightCommand:
        if (flags.rawValue & kDeviceRightCmdMask) != 0 {
            return true
        }
        return flags.contains(.maskCommand) && (flags.rawValue & kDeviceLeftCmdMask) == 0
    case .optionSpace:
        return false
    }
}

private func hasDisallowedModifiers(flags: CGEventFlags, hotkey: HotkeyId) -> Bool {
    switch hotkey {
    case .fn:
        let disallowed: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]
        return !flags.intersection(disallowed).isEmpty
    case .rightOption:
        let disallowed: CGEventFlags = [.maskCommand, .maskControl, .maskShift]
        if !flags.intersection(disallowed).isEmpty {
            return true
        }
        return (flags.rawValue & kDeviceLeftAltMask) != 0
    case .rightCommand:
        let disallowed: CGEventFlags = [.maskAlternate, .maskControl, .maskShift]
        if !flags.intersection(disallowed).isEmpty {
            return true
        }
        return (flags.rawValue & kDeviceLeftCmdMask) != 0
    case .optionSpace:
        let disallowed: CGEventFlags = [.maskCommand, .maskControl]
        return !flags.intersection(disallowed).isEmpty
    }
}

// MARK: - Hook State Machine

private final class HookState {
    var hotkey: HotkeyId = .fn
    var doubleTapHandsFree: Bool = true
    var swallowTrigger: Bool = true
    var tapMaxMs: Int64 = 380
    var doubleTapGapMs: Int64 = 480

    var isRecording: Bool = false
    var isTriggerDown: Bool = false
    var triggerDownMonoMs: Int64 = 0
    var chordContaminated: Bool = false
    var consumedByHandsFree: Bool = false
    var handsFreeActive: Bool = false
    var lastCleanTapUpMonoMs: Int64? = nil
    var swallowNextSpaceUp: Bool = false

    var flagsTap: CFMachPort? = nil
    var keyTap: CFMachPort? = nil
    var flagsRunLoopSource: CFRunLoopSource? = nil
    var keyRunLoopSource: CFRunLoopSource? = nil
    var tapsInstalled: Bool = false
    var permissionTimer: DispatchSourceTimer? = nil
    var watchdogTimer: DispatchSourceTimer? = nil
    var appNapActivity: NSObjectProtocol? = nil
    var workspaceObservers: [NSObjectProtocol] = []
    var hadAccessibilityDenial: Bool = false

    func resetTransientState(clearHandsFree: Bool) {
        isTriggerDown = false
        triggerDownMonoMs = 0
        chordContaminated = false
        consumedByHandsFree = false
        swallowNextSpaceUp = false
        lastCleanTapUpMonoMs = nil
        if clearHandsFree {
            handsFreeActive = false
        }
    }

    func applyConfigure(_ cmd: StdinCommand) {
        var hotkeyChanged = false
        if let rawHotkey = cmd.hotkey, let parsed = HotkeyId(rawValue: rawHotkey) {
            if parsed != hotkey {
                hotkey = parsed
                hotkeyChanged = true
            }
        }
        if let dt = cmd.doubleTapHandsFree {
            doubleTapHandsFree = dt
            if !dt {
                handsFreeActive = false
                lastCleanTapUpMonoMs = nil
            }
        }
        if let sw = cmd.swallowTrigger {
            swallowTrigger = sw
        } else if let swAlt = cmd.swallowTriggerKey {
            swallowTrigger = swAlt
        }
        if let maxMs = cmd.tapMaxMs, maxMs > 0 {
            tapMaxMs = maxMs
        }
        if let gapMs = cmd.doubleTapGapMs, gapMs > 0 {
            doubleTapGapMs = gapMs
        }
        if hotkeyChanged {
            resetTransientState(clearHandsFree: true)
        }
    }

    func applyRecordingState(_ recording: Bool, handsFree: Bool?, clearHandsFree: Bool) {
        isRecording = recording
        if let explicitHandsFree = handsFree {
            handsFreeActive = explicitHandsFree
        } else if !recording && clearHandsFree {
            handsFreeActive = false
        }
    }

    func handleTriggerDown(nowMonoMs: Int64, nowEpochMs: Int64) {
        if isTriggerDown {
            return
        }

        isTriggerDown = true
        triggerDownMonoMs = nowMonoMs
        chordContaminated = false
        consumedByHandsFree = false

        // If hands-free is already active, a single clean press toggles it off.
        if handsFreeActive {
            handsFreeActive = false
            lastCleanTapUpMonoMs = nil
            consumedByHandsFree = true
            emit(HandsFreeToggleEvent(active: false, hotkey: hotkey.rawValue, ts: nowEpochMs))
            return
        }

        // If double-tap hands-free is enabled and this second clean press occurs within gap window.
        if doubleTapHandsFree, let prevUpMs = lastCleanTapUpMonoMs {
            let gapMs = nowMonoMs - prevUpMs
            if gapMs >= 0 && gapMs <= doubleTapGapMs {
                handsFreeActive = true
                lastCleanTapUpMonoMs = nil
                consumedByHandsFree = true
                emit(HandsFreeToggleEvent(active: true, hotkey: hotkey.rawValue, ts: nowEpochMs))
                return
            }
        }

        lastCleanTapUpMonoMs = nil
        emit(HotkeyDownEvent(hotkey: hotkey.rawValue, ts: nowEpochMs))
    }

    /// Returns true if the release was clean (not chord-contaminated).
    @discardableResult
    func handleTriggerUp(nowMonoMs: Int64, nowEpochMs: Int64) -> Bool {
        if !isTriggerDown {
            return false
        }

        let wasContaminated = chordContaminated
        let wasHandsFreeConsumed = consumedByHandsFree
        let durationMs = max(0, nowMonoMs - triggerDownMonoMs)

        isTriggerDown = false
        chordContaminated = false
        consumedByHandsFree = false

        if wasHandsFreeConsumed {
            return true
        }

        if wasContaminated {
            lastCleanTapUpMonoMs = nil
            return false
        }

        emit(HotkeyUpEvent(hotkey: hotkey.rawValue, durationMs: durationMs, ts: nowEpochMs))

        if doubleTapHandsFree && durationMs <= tapMaxMs {
            lastCleanTapUpMonoMs = nowMonoMs
        } else {
            lastCleanTapUpMonoMs = nil
        }

        return true
    }

    func contaminateChord(reason: String, nowEpochMs: Int64) {
        guard isTriggerDown && !chordContaminated && !consumedByHandsFree else {
            return
        }
        chordContaminated = true
        lastCleanTapUpMonoMs = nil
        emit(HotkeyCancelEvent(reason: reason, ts: nowEpochMs))
    }

    func handleEscapeWhileRecording(nowEpochMs: Int64) {
        handsFreeActive = false
        lastCleanTapUpMonoMs = nil
        if isTriggerDown {
            chordContaminated = true
        }
        emit(CancelEvent(reason: "escape", ts: nowEpochMs))
    }

    func installTaps() -> Bool {
        if tapsInstalled {
            return true
        }

        let userInfo = Unmanaged.passUnretained(self).toOpaque()
        let flagsMask = CGEventMask(1 << CGEventType.flagsChanged.rawValue)
        let keyMask = CGEventMask((1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue))

        guard let createdFlagsTap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: flagsMask,
            callback: flagsTapCallback,
            userInfo: userInfo
        ) else {
            return false
        }

        guard let createdKeyTap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: keyMask,
            callback: keyTapCallback,
            userInfo: userInfo
        ) else {
            CFMachPortInvalidate(createdFlagsTap)
            return false
        }

        guard let fSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, createdFlagsTap, 0),
              let kSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, createdKeyTap, 0) else {
            CFMachPortInvalidate(createdFlagsTap)
            CFMachPortInvalidate(createdKeyTap)
            return false
        }

        let runLoop = CFRunLoopGetMain()
        CFRunLoopAddSource(runLoop, fSource, .commonModes)
        CFRunLoopAddSource(runLoop, kSource, .commonModes)

        CGEvent.tapEnable(tap: createdFlagsTap, enable: true)
        CGEvent.tapEnable(tap: createdKeyTap, enable: true)

        flagsTap = createdFlagsTap
        keyTap = createdKeyTap
        flagsRunLoopSource = fSource
        keyRunLoopSource = kSource
        tapsInstalled = true
        return true
    }

    func teardownTaps() {
        let runLoop = CFRunLoopGetMain()
        if let fSource = flagsRunLoopSource {
            CFRunLoopRemoveSource(runLoop, fSource, .commonModes)
            flagsRunLoopSource = nil
        }
        if let kSource = keyRunLoopSource {
            CFRunLoopRemoveSource(runLoop, kSource, .commonModes)
            keyRunLoopSource = nil
        }
        if let fTap = flagsTap {
            CGEvent.tapEnable(tap: fTap, enable: false)
            CFMachPortInvalidate(fTap)
            flagsTap = nil
        }
        if let kTap = keyTap {
            CGEvent.tapEnable(tap: kTap, enable: false)
            CFMachPortInvalidate(kTap)
            keyTap = nil
        }
        tapsInstalled = false
    }

    func ensureTapsHealthy(forceReinstall: Bool) {
        if !isAccessibilityTrusted(prompt: false) {
            // Only report permission_denied if TCC genuinely revoked trust.
            if tapsInstalled {
                teardownTaps()
            }
            if !hadAccessibilityDenial {
                hadAccessibilityDenial = true
                emit(PermissionsEvent(
                    event: "permission_denied",
                    accessibility: false,
                    inputMonitoring: isInputMonitoringTrusted(),
                    ts: nowEpochMs()
                ))
            }
            startPermissionPoller()
            return
        }

        if !tapsInstalled {
            if installTaps() {
                permissionTimer?.cancel()
                permissionTimer = nil
                let ts = nowEpochMs()
                if hadAccessibilityDenial {
                    hadAccessibilityDenial = false
                    emit(PermissionsEvent(
                        event: "permission_granted",
                        accessibility: true,
                        inputMonitoring: isInputMonitoringTrusted(),
                        ts: ts
                    ))
                }
                emit(ReadyEvent(hotkey: hotkey.rawValue, ts: ts))
            } else {
                startPermissionPoller()
            }
            return
        }

        let flagsHealthy = flagsTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false
        let keyHealthy = keyTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false

        if !forceReinstall && flagsHealthy && keyHealthy {
            return
        }

        if !forceReinstall {
            if let fTap = flagsTap, CFMachPortIsValid(fTap), !CGEvent.tapIsEnabled(tap: fTap) {
                CGEvent.tapEnable(tap: fTap, enable: true)
            }
            if let kTap = keyTap, CFMachPortIsValid(kTap), !CGEvent.tapIsEnabled(tap: kTap) {
                CGEvent.tapEnable(tap: kTap, enable: true)
            }
            let recoveredFlags = flagsTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false
            let recoveredKey = keyTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false
            if recoveredFlags && recoveredKey {
                emit(TapReenabledEvent(tap: "watchdog", ts: nowEpochMs()))
                return
            }
        }

        // Cleanly rebuild both taps (handles post-sleep WindowServer tap invalidation).
        teardownTaps()
        if installTaps() {
            emit(TapReenabledEvent(tap: forceReinstall ? "wake_reinstall" : "watchdog_reinstall", ts: nowEpochMs()))
        } else {
            // Transient failure (e.g., lock screen still transitioning) — retry via poller WITHOUT
            // emitting a false permission_denied while AXIsProcessTrusted() is still true.
            startPermissionPoller()
        }
    }

    func startPermissionPoller() {
        if permissionTimer != nil {
            return
        }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.main)
        timer.schedule(deadline: .now() + .milliseconds(1000), repeating: .milliseconds(1000))
        timer.setEventHandler { [weak self] in
            guard let strongSelf = self else {
                return
            }
            if isAccessibilityTrusted(prompt: false) {
                if strongSelf.installTaps() {
                    strongSelf.permissionTimer?.cancel()
                    strongSelf.permissionTimer = nil
                    let ts = nowEpochMs()
                    let wasDenied = strongSelf.hadAccessibilityDenial
                    strongSelf.hadAccessibilityDenial = false
                    if wasDenied {
                        emit(PermissionsEvent(
                            event: "permission_granted",
                            accessibility: true,
                            inputMonitoring: isInputMonitoringTrusted(),
                            ts: ts
                        ))
                    }
                    emit(ReadyEvent(hotkey: strongSelf.hotkey.rawValue, ts: ts))
                }
            }
        }
        permissionTimer = timer
        timer.resume()
    }

    func startHealthWatchdog() {
        if watchdogTimer != nil {
            return
        }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.main)
        timer.schedule(deadline: .now() + .seconds(30), repeating: .seconds(30))
        timer.setEventHandler { [weak self] in
            self?.ensureTapsHealthy(forceReinstall: false)
        }
        watchdogTimer = timer
        timer.resume()
    }

    func installSystemObservers() {
        if appNapActivity == nil {
            appNapActivity = ProcessInfo.processInfo.beginActivity(
                options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                reason: "Global dictation hotkey monitor"
            )
        }

        if !workspaceObservers.isEmpty {
            return
        }

        let center = NSWorkspace.shared.notificationCenter
        let wakeNames: [Notification.Name] = [
            NSWorkspace.didWakeNotification,
            NSWorkspace.screensDidWakeNotification,
            NSWorkspace.sessionDidBecomeActiveNotification
        ]

        for name in wakeNames {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                guard let strongSelf = self else { return }
                strongSelf.resetTransientState(clearHandsFree: false)
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500)) { [weak self] in
                    self?.ensureTapsHealthy(forceReinstall: true)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(2500)) { [weak self] in
                    self?.ensureTapsHealthy(forceReinstall: false)
                }
            }
            workspaceObservers.append(token)
        }
    }
}

// MARK: - Capture-Free CGEventTap Callbacks

private func flagsTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo = userInfo else {
        return Unmanaged.passUnretained(event)
    }
    let state = Unmanaged<HookState>.fromOpaque(userInfo).takeUnretainedValue()

    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = state.flagsTap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        emit(TapReenabledEvent(tap: "flags", ts: nowEpochMs()))
        return Unmanaged.passUnretained(event)
    }

    guard type == .flagsChanged else {
        return Unmanaged.passUnretained(event)
    }

    if event.getIntegerValueField(.eventSourceUserData) == kPitchFlowSyntheticEventTag {
        return Unmanaged.passUnretained(event)
    }

    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    let flags = event.flags
    let epochNow = nowEpochMs()
    let monoNow = nowMonotonicMs()

    if !state.hotkey.isModifierOnly {
        // option_space: check if a non-trigger modifier was pressed while held
        if state.isTriggerDown && hasDisallowedModifiers(flags: flags, hotkey: state.hotkey) {
            state.contaminateChord(reason: "chord", nowEpochMs: epochNow)
        }
        return Unmanaged.passUnretained(event)
    }

    let triggerActive = isModifierTriggerActive(flags: flags, hotkey: state.hotkey)
    let disallowed = hasDisallowedModifiers(flags: flags, hotkey: state.hotkey)

    if state.hotkey.matchesModifierKeyCode(keyCode) {
        if triggerActive {
            if !disallowed {
                state.handleTriggerDown(nowMonoMs: monoNow, nowEpochMs: epochNow)
                if state.hotkey == .fn && state.swallowTrigger {
                    return nil
                }
            }
        } else if state.isTriggerDown {
            let wasClean = state.handleTriggerUp(nowMonoMs: monoNow, nowEpochMs: epochNow)
            if state.hotkey == .fn && state.swallowTrigger && wasClean {
                return nil
            }
        }
        return Unmanaged.passUnretained(event)
    }

    // Another modifier changed while trigger is held
    if state.isTriggerDown {
        if !triggerActive {
            let wasClean = state.handleTriggerUp(nowMonoMs: monoNow, nowEpochMs: epochNow)
            if state.hotkey == .fn && state.swallowTrigger && wasClean {
                return nil
            }
        } else if disallowed {
            state.contaminateChord(reason: "chord", nowEpochMs: epochNow)
        }
    }

    return Unmanaged.passUnretained(event)
}

private func keyTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo = userInfo else {
        return Unmanaged.passUnretained(event)
    }
    let state = Unmanaged<HookState>.fromOpaque(userInfo).takeUnretainedValue()

    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = state.keyTap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        emit(TapReenabledEvent(tap: "key", ts: nowEpochMs()))
        return Unmanaged.passUnretained(event)
    }

    guard type == .keyDown || type == .keyUp else {
        return Unmanaged.passUnretained(event)
    }

    if event.getIntegerValueField(.eventSourceUserData) == kPitchFlowSyntheticEventTag {
        return Unmanaged.passUnretained(event)
    }

    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    let flags = event.flags
    let isAutorepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
    let epochNow = nowEpochMs()
    let monoNow = nowMonotonicMs()

    // Escape cancel while recording
    if type == .keyDown && keyCode == kKeyCodeEscape {
        if state.isRecording {
            state.handleEscapeWhileRecording(nowEpochMs: epochNow)
            return nil
        }
        if state.isTriggerDown {
            state.contaminateChord(reason: "escape", nowEpochMs: epochNow)
        }
        return Unmanaged.passUnretained(event)
    }

    // Option+Space trigger handling
    if state.hotkey == .optionSpace && keyCode == kKeyCodeSpace {
        if type == .keyDown {
            if isAutorepeat {
                if state.isTriggerDown || state.swallowNextSpaceUp {
                    return nil
                }
                return Unmanaged.passUnretained(event)
            }
            let altHeld = flags.contains(.maskAlternate)
            let disallowed = hasDisallowedModifiers(flags: flags, hotkey: .optionSpace)
            if altHeld && !disallowed {
                state.swallowNextSpaceUp = true
                state.handleTriggerDown(nowMonoMs: monoNow, nowEpochMs: epochNow)
                return nil
            }
        } else if type == .keyUp {
            if state.isTriggerDown || state.swallowNextSpaceUp {
                if state.isTriggerDown {
                    state.handleTriggerUp(nowMonoMs: monoNow, nowEpochMs: epochNow)
                }
                state.swallowNextSpaceUp = false
                return nil
            }
        }
        return Unmanaged.passUnretained(event)
    }

    // Any other keyDown while trigger is held contaminates the chord
    if type == .keyDown && state.isTriggerDown {
        state.contaminateChord(reason: "chord", nowEpochMs: epochNow)
    }

    return Unmanaged.passUnretained(event)
}

// MARK: - Stdin Command Reader

private func startStdinReader(state: HookState) {
    let queue = DispatchQueue(label: "com.pitchflow.keyhook.stdin", qos: .userInteractive)
    queue.async {
        let decoder = JSONDecoder()
        while let line = readLine(strippingNewline: true) {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                continue
            }
            guard let data = trimmed.data(using: .utf8) else {
                continue
            }
            guard let cmd = try? decoder.decode(StdinCommand.self, from: data) else {
                continue
            }

            if cmd.cmd == "quit" {
                DispatchQueue.main.async {
                    exit(0)
                }
                usleep(50_000)
                exit(0)
            }

            DispatchQueue.main.async {
                switch cmd.cmd {
                case "configure":
                    state.applyConfigure(cmd)
                case "set_recording_state":
                    if let recording = cmd.isRecording {
                        state.applyRecordingState(
                            recording,
                            handsFree: cmd.handsFree,
                            clearHandsFree: cmd.clearHandsFree ?? false
                        )
                    }
                case "check_permissions":
                    emit(PermissionsEvent(
                        event: "permissions",
                        accessibility: isAccessibilityTrusted(prompt: false),
                        inputMonitoring: isInputMonitoringTrusted(),
                        ts: nowEpochMs()
                    ))
                case "refresh_taps":
                    state.resetTransientState(clearHandsFree: false)
                    state.ensureTapsHealthy(forceReinstall: true)
                default:
                    break
                }
            }
        }

        // Stdin EOF -> exit immediately after draining any queued commands so no orphan event tap ever lingers
        DispatchQueue.main.async {
            exit(0)
        }
        usleep(50_000)
        exit(0)
    }
}

// MARK: - Entry Point

private func main() {
    setbuf(stdout, nil)

    if CommandLine.arguments.contains("--check-only") {
        emit(PermissionsEvent(
            event: "permissions",
            accessibility: isAccessibilityTrusted(prompt: false),
            inputMonitoring: isInputMonitoringTrusted(),
            ts: nowEpochMs()
        ))
        exit(0)
    }

    let state = HookState()
    state.installSystemObservers()

    let trusted = isAccessibilityTrusted(prompt: false)
    if trusted {
        if state.installTaps() {
            emit(ReadyEvent(hotkey: state.hotkey.rawValue, ts: nowEpochMs()))
        } else {
            // Accessibility is granted, but WindowServer rejected tap creation transiently
            // (e.g., during login/unlock transition). Retry silently without emitting a false
            // permission_denied event that would mislead the UI or trigger a TCC reset.
            emit(PermissionsEvent(
                event: "permissions",
                accessibility: true,
                inputMonitoring: isInputMonitoringTrusted(),
                ts: nowEpochMs()
            ))
            state.startPermissionPoller()
        }
    } else {
        state.hadAccessibilityDenial = true
        emit(PermissionsEvent(
            event: "permission_denied",
            accessibility: false,
            inputMonitoring: isInputMonitoringTrusted(),
            ts: nowEpochMs()
        ))
        state.startPermissionPoller()
    }

    state.startHealthWatchdog()
    startStdinReader(state: state)
    CFRunLoopRun()
}

main()
