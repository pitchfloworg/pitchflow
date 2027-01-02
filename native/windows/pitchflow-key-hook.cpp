#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <shellapi.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr ULONG_PTR kPitchFlowSyntheticExtraInfo = 0x50465053;
constexpr UINT WM_PF_STDIN_CMD = WM_APP + 101;
constexpr UINT WM_PF_STDIN_EOF = WM_APP + 102;
constexpr UINT_PTR kWatchdogTimerId = 1;
constexpr UINT kWatchdogIntervalMs = 30000;
constexpr int64_t kAltGrSuppressWindowMs = 25;

enum class HotkeyId {
  RightAlt,
  RightCtrl,
  CtrlWin,
  AltSpace
};

std::string hotkeyToString(HotkeyId id) {
  switch (id) {
    case HotkeyId::RightAlt:
      return "right_alt";
    case HotkeyId::RightCtrl:
      return "right_ctrl";
    case HotkeyId::CtrlWin:
      return "ctrl_win";
    case HotkeyId::AltSpace:
      return "alt_space";
  }
  return "right_alt";
}

std::optional<HotkeyId> parseHotkey(const std::string& raw) {
  if (raw == "right_alt" || raw == "right_option" || raw == "fn") {
    return HotkeyId::RightAlt;
  }
  if (raw == "right_ctrl") {
    return HotkeyId::RightCtrl;
  }
  if (raw == "ctrl_win" || raw == "right_command") {
    return HotkeyId::CtrlWin;
  }
  if (raw == "alt_space" || raw == "option_space") {
    return HotkeyId::AltSpace;
  }
  return std::nullopt;
}

int64_t nowEpochMs() {
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

int64_t nowMonotonicMs() {
  return static_cast<int64_t>(GetTickCount64());
}

std::mutex g_stdoutMutex;

void emitRawLine(const std::string& json) {
  std::lock_guard<std::mutex> lock(g_stdoutMutex);
  HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
  if (hOut == nullptr || hOut == INVALID_HANDLE_VALUE) {
    return;
  }
  std::string line = json;
  line.push_back('\n');
  DWORD totalWritten = 0;
  while (totalWritten < line.size()) {
    DWORD written = 0;
    if (!WriteFile(hOut, line.data() + totalWritten,
                   static_cast<DWORD>(line.size() - totalWritten), &written, nullptr)) {
      break;
    }
    if (written == 0) break;
    totalWritten += written;
  }
  FlushFileBuffers(hOut);
}

std::string jsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\b':
        out += "\\b";
        break;
      case '\f':
        out += "\\f";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

void emitReady(const std::string& hotkey, int64_t ts) {
  emitRawLine("{\"event\":\"ready\",\"hotkey\":\"" + jsonEscape(hotkey) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

void emitPermissions(const std::string& evName, bool accessibility, bool inputMonitoring,
                     int64_t ts) {
  emitRawLine("{\"event\":\"" + jsonEscape(evName) + "\",\"accessibility\":" +
              (accessibility ? "true" : "false") + ",\"inputMonitoring\":" +
              (inputMonitoring ? "true" : "false") + ",\"ts\":" + std::to_string(ts) + "}");
}

void emitHotkeyDown(const std::string& hotkey, int64_t ts) {
  emitRawLine("{\"event\":\"hotkey_down\",\"hotkey\":\"" + jsonEscape(hotkey) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

void emitHotkeyUp(const std::string& hotkey, int64_t durationMs, int64_t ts) {
  emitRawLine("{\"event\":\"hotkey_up\",\"hotkey\":\"" + jsonEscape(hotkey) +
              "\",\"durationMs\":" + std::to_string(durationMs) +
              ",\"ts\":" + std::to_string(ts) + "}");
}

void emitHotkeyCancel(const std::string& reason, int64_t ts) {
  emitRawLine("{\"event\":\"hotkey_cancel\",\"reason\":\"" + jsonEscape(reason) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

void emitHandsFreeToggle(bool active, const std::string& hotkey, int64_t ts) {
  emitRawLine("{\"event\":\"handsfree_toggle\",\"active\":" +
              std::string(active ? "true" : "false") + ",\"hotkey\":\"" + jsonEscape(hotkey) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

void emitCancel(const std::string& reason, int64_t ts) {
  emitRawLine("{\"event\":\"cancel\",\"reason\":\"" + jsonEscape(reason) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

void emitTapReenabled(const std::string& tap, int64_t ts) {
  emitRawLine("{\"event\":\"tap_reenabled\",\"tap\":\"" + jsonEscape(tap) +
              "\",\"ts\":" + std::to_string(ts) + "}");
}

// Lightweight flat JSON field extractors for the tiny stdin command schema.
std::optional<std::string> extractJsonString(const std::string& json, const std::string& key) {
  std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return std::nullopt;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return std::nullopt;
  pos += 1;
  while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
  if (pos >= json.size() || json[pos] != '"') return std::nullopt;
  ++pos;
  std::string out;
  while (pos < json.size()) {
    char c = json[pos++];
    if (c == '\\' && pos < json.size()) {
      char esc = json[pos++];
      switch (esc) {
        case '"':
          out.push_back('"');
          break;
        case '\\':
          out.push_back('\\');
          break;
        case 'n':
          out.push_back('\n');
          break;
        case 'r':
          out.push_back('\r');
          break;
        case 't':
          out.push_back('\t');
          break;
        default:
          out.push_back(esc);
          break;
      }
    } else if (c == '"') {
      return out;
    } else {
      out.push_back(c);
    }
  }
  return std::nullopt;
}

std::optional<bool> extractJsonBool(const std::string& json, const std::string& key) {
  std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return std::nullopt;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return std::nullopt;
  pos += 1;
  while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
  if (json.compare(pos, 4, "true") == 0) return true;
  if (json.compare(pos, 5, "false") == 0) return false;
  return std::nullopt;
}

std::optional<int64_t> extractJsonInt(const std::string& json, const std::string& key) {
  std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return std::nullopt;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return std::nullopt;
  pos += 1;
  while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
  if (pos >= json.size()) return std::nullopt;
  char* endPtr = nullptr;
  long long val = std::strtoll(json.c_str() + pos, &endPtr, 10);
  if (endPtr == json.c_str() + pos) return std::nullopt;
  return static_cast<int64_t>(val);
}

struct HookState {
  HotkeyId hotkey = HotkeyId::RightAlt;
  std::string reportedHotkey = "right_alt";
  bool doubleTapHandsFree = true;
  bool swallowTrigger = true;
  int64_t tapMaxMs = 380;
  int64_t doubleTapGapMs = 480;

  bool isRecording = false;
  bool isTriggerDown = false;
  int64_t triggerDownMonoMs = 0;
  bool chordContaminated = false;
  bool consumedByHandsFree = false;
  bool handsFreeActive = false;
  std::optional<int64_t> lastCleanTapUpMonoMs;
  bool swallowNextSpaceUp = false;
  bool swallowNextWinUp = false;

  // Live modifier key tracking
  bool leftCtrlDown = false;
  bool rightCtrlDown = false;
  bool leftAltDown = false;
  bool rightAltDown = false;
  bool leftShiftDown = false;
  bool rightShiftDown = false;
  bool leftWinDown = false;
  bool rightWinDown = false;
  int64_t lastLeftCtrlDownMonoMs = 0;
  bool leftCtrlLooksLikeAltGr = false;

  HHOOK keyboardHook = nullptr;
  HWND msgHwnd = nullptr;

  void resetTransientState(bool clearHandsFree) {
    isTriggerDown = false;
    triggerDownMonoMs = 0;
    chordContaminated = false;
    consumedByHandsFree = false;
    swallowNextSpaceUp = false;
    swallowNextWinUp = false;
    lastCleanTapUpMonoMs = std::nullopt;
    leftCtrlDown = false;
    rightCtrlDown = false;
    leftAltDown = false;
    rightAltDown = false;
    leftShiftDown = false;
    rightShiftDown = false;
    leftWinDown = false;
    rightWinDown = false;
    leftCtrlLooksLikeAltGr = false;
    if (clearHandsFree) {
      handsFreeActive = false;
    }
  }

  void applyConfigure(const std::string& json) {
    bool hotkeyChanged = false;
    if (auto raw = extractJsonString(json, "hotkey")) {
      if (auto parsed = parseHotkey(*raw)) {
        if (*parsed != hotkey) {
          hotkey = *parsed;
          hotkeyChanged = true;
        }
        reportedHotkey = hotkeyToString(hotkey);
      }
    }
    if (auto dt = extractJsonBool(json, "doubleTapHandsFree")) {
      doubleTapHandsFree = *dt;
      if (!doubleTapHandsFree) {
        handsFreeActive = false;
        lastCleanTapUpMonoMs = std::nullopt;
      }
    }
    if (auto sw = extractJsonBool(json, "swallowTrigger")) {
      swallowTrigger = *sw;
    } else if (auto swAlt = extractJsonBool(json, "swallowTriggerKey")) {
      swallowTrigger = *swAlt;
    }
    if (auto maxMs = extractJsonInt(json, "tapMaxMs"); maxMs && *maxMs > 0) {
      tapMaxMs = *maxMs;
    }
    if (auto gapMs = extractJsonInt(json, "doubleTapGapMs"); gapMs && *gapMs > 0) {
      doubleTapGapMs = *gapMs;
    }
    if (hotkeyChanged) {
      resetTransientState(true);
    }
  }

  void applyRecordingState(const std::string& json) {
    auto rec = extractJsonBool(json, "isRecording");
    if (!rec) return;
    isRecording = *rec;
    auto hf = extractJsonBool(json, "handsFree");
    auto clearHf = extractJsonBool(json, "clearHandsFree").value_or(false);
    if (hf.has_value()) {
      handsFreeActive = *hf;
    } else if (!isRecording && clearHf) {
      handsFreeActive = false;
    }
  }

  void handleTriggerDown(int64_t monoNow, int64_t epochNow) {
    if (isTriggerDown) return;

    isTriggerDown = true;
    triggerDownMonoMs = monoNow;
    chordContaminated = false;
    consumedByHandsFree = false;

    if (handsFreeActive) {
      handsFreeActive = false;
      lastCleanTapUpMonoMs = std::nullopt;
      consumedByHandsFree = true;
      emitHandsFreeToggle(false, reportedHotkey, epochNow);
      return;
    }

    if (doubleTapHandsFree && lastCleanTapUpMonoMs.has_value()) {
      int64_t gapMs = monoNow - *lastCleanTapUpMonoMs;
      if (gapMs >= 0 && gapMs <= doubleTapGapMs) {
        handsFreeActive = true;
        lastCleanTapUpMonoMs = std::nullopt;
        consumedByHandsFree = true;
        emitHandsFreeToggle(true, reportedHotkey, epochNow);
        return;
      }
    }

    lastCleanTapUpMonoMs = std::nullopt;
    emitHotkeyDown(reportedHotkey, epochNow);
  }

  bool handleTriggerUp(int64_t monoNow, int64_t epochNow) {
    if (!isTriggerDown) return false;

    bool wasContaminated = chordContaminated;
    bool wasHandsFreeConsumed = consumedByHandsFree;
    int64_t durationMs = std::max<int64_t>(0, monoNow - triggerDownMonoMs);

    isTriggerDown = false;
    chordContaminated = false;
    consumedByHandsFree = false;

    if (wasHandsFreeConsumed) {
      return true;
    }

    if (wasContaminated) {
      lastCleanTapUpMonoMs = std::nullopt;
      return false;
    }

    emitHotkeyUp(reportedHotkey, durationMs, epochNow);

    if (doubleTapHandsFree && durationMs <= tapMaxMs) {
      lastCleanTapUpMonoMs = monoNow;
    } else {
      lastCleanTapUpMonoMs = std::nullopt;
    }

    return true;
  }

  void contaminateChord(const std::string& reason, int64_t epochNow) {
    if (!isTriggerDown || chordContaminated || consumedByHandsFree) {
      return;
    }
    chordContaminated = true;
    lastCleanTapUpMonoMs = std::nullopt;
    emitHotkeyCancel(reason, epochNow);
  }

  void handleEscapeWhileRecording(int64_t epochNow) {
    handsFreeActive = false;
    lastCleanTapUpMonoMs = std::nullopt;
    if (isTriggerDown) {
      chordContaminated = true;
    }
    emitCancel("escape", epochNow);
  }

  bool anyCtrlDown() const { return leftCtrlDown || rightCtrlDown; }
  bool anyAltDown() const { return leftAltDown || rightAltDown; }
  bool anyShiftDown() const { return leftShiftDown || rightShiftDown; }
  bool anyWinDown() const { return leftWinDown || rightWinDown; }

  bool hasDisallowedModifiersForCurrentHotkey() const {
    switch (hotkey) {
      case HotkeyId::RightAlt: {
        bool realLeftCtrl = leftCtrlDown && !leftCtrlLooksLikeAltGr;
        return realLeftCtrl || rightCtrlDown || leftAltDown || anyShiftDown() || anyWinDown();
      }
      case HotkeyId::RightCtrl:
        return leftCtrlDown || anyAltDown() || anyShiftDown() || anyWinDown();
      case HotkeyId::CtrlWin:
        return anyAltDown() || anyShiftDown();
      case HotkeyId::AltSpace:
        return anyCtrlDown() || anyWinDown();
    }
    return false;
  }
};

HookState g_state;

LRESULT CALLBACK LowLevelKeyboardProc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode != HC_ACTION || lParam == 0) {
    return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
  }

  const auto* kb = reinterpret_cast<const KBDLLHOOKSTRUCT*>(lParam);
  if (kb->dwExtraInfo == kPitchFlowSyntheticExtraInfo) {
    return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
  }

  const bool isDown = (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN);
  const bool isUp = (wParam == WM_KEYUP || wParam == WM_SYSKEYUP);
  if (!isDown && !isUp) {
    return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
  }

  const DWORD vk = kb->vkCode;
  const int64_t monoNow = nowMonotonicMs();
  const int64_t epochNow = nowEpochMs();

  // Track modifier transitions first
  bool isModifierKey = false;
  switch (vk) {
    case VK_LCONTROL:
      isModifierKey = true;
      if (isDown) {
        if (!g_state.leftCtrlDown) {
          g_state.lastLeftCtrlDownMonoMs = monoNow;
        }
        g_state.leftCtrlDown = true;
      } else {
        g_state.leftCtrlDown = false;
        g_state.leftCtrlLooksLikeAltGr = false;
      }
      break;
    case VK_RCONTROL:
      isModifierKey = true;
      g_state.rightCtrlDown = isDown;
      break;
    case VK_LMENU:
      isModifierKey = true;
      g_state.leftAltDown = isDown;
      break;
    case VK_RMENU:
      isModifierKey = true;
      if (isDown && g_state.leftCtrlDown &&
          (monoNow - g_state.lastLeftCtrlDownMonoMs) <= kAltGrSuppressWindowMs) {
        // AltGr on international Windows layouts sends synthetic LControl immediately before RMenu.
        g_state.leftCtrlLooksLikeAltGr = true;
      }
      g_state.rightAltDown = isDown;
      if (isUp) {
        g_state.leftCtrlLooksLikeAltGr = false;
      }
      break;
    case VK_LSHIFT:
      isModifierKey = true;
      g_state.leftShiftDown = isDown;
      break;
    case VK_RSHIFT:
      isModifierKey = true;
      g_state.rightShiftDown = isDown;
      break;
    case VK_LWIN:
      isModifierKey = true;
      g_state.leftWinDown = isDown;
      break;
    case VK_RWIN:
      isModifierKey = true;
      g_state.rightWinDown = isDown;
      break;
    default:
      break;
  }

  // Escape cancels active recording
  if (isDown && vk == VK_ESCAPE) {
    if (g_state.isRecording) {
      g_state.handleEscapeWhileRecording(epochNow);
      return 1;
    }
    if (g_state.isTriggerDown) {
      g_state.contaminateChord("escape", epochNow);
    }
    return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
  }

  // Hotkey-specific handling
  switch (g_state.hotkey) {
    case HotkeyId::RightAlt: {
      if (vk == VK_RMENU) {
        if (isDown) {
          if (!g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.handleTriggerDown(monoNow, epochNow);
            if (g_state.swallowTrigger) {
              return 1;
            }
          }
        } else if (isUp && g_state.isTriggerDown) {
          bool wasClean = g_state.handleTriggerUp(monoNow, epochNow);
          if (g_state.swallowTrigger && wasClean) {
            return 1;
          }
        }
        return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
      }

      // Don't let AltGr's synthetic LControl contaminate RightAlt
      if (vk == VK_LCONTROL && g_state.leftCtrlLooksLikeAltGr) {
        return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
      }

      if (g_state.isTriggerDown) {
        if (isModifierKey) {
          if (g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.contaminateChord("chord", epochNow);
          }
        } else if (isDown) {
          g_state.contaminateChord("chord", epochNow);
        }
      }
      return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
    }

    case HotkeyId::RightCtrl: {
      if (vk == VK_RCONTROL) {
        if (isDown) {
          if (!g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.handleTriggerDown(monoNow, epochNow);
            if (g_state.swallowTrigger) {
              return 1;
            }
          }
        } else if (isUp && g_state.isTriggerDown) {
          bool wasClean = g_state.handleTriggerUp(monoNow, epochNow);
          if (g_state.swallowTrigger && wasClean) {
            return 1;
          }
        }
        return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
      }

      if (g_state.isTriggerDown) {
        if (isModifierKey) {
          if (g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.contaminateChord("chord", epochNow);
          }
        } else if (isDown) {
          g_state.contaminateChord("chord", epochNow);
        }
      }
      return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
    }

    case HotkeyId::CtrlWin: {
      const bool isCtrlKey = (vk == VK_LCONTROL || vk == VK_RCONTROL);
      const bool isWinKey = (vk == VK_LWIN || vk == VK_RWIN);
      const bool bothHeld = g_state.anyCtrlDown() && g_state.anyWinDown();

      if (isCtrlKey || isWinKey) {
        if (isDown && bothHeld && !g_state.hasDisallowedModifiersForCurrentHotkey()) {
          g_state.handleTriggerDown(monoNow, epochNow);
          if (isWinKey) {
            g_state.swallowNextWinUp = true;
            return 1;
          }
        } else if (isUp && g_state.isTriggerDown && !bothHeld) {
          g_state.handleTriggerUp(monoNow, epochNow);
          if (isWinKey && g_state.swallowNextWinUp) {
            g_state.swallowNextWinUp = false;
            return 1;
          }
        } else if (isUp && isWinKey && g_state.swallowNextWinUp) {
          g_state.swallowNextWinUp = false;
          return 1;
        }
        return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
      }

      if (g_state.isTriggerDown) {
        if (isModifierKey) {
          if (g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.contaminateChord("chord", epochNow);
          }
        } else if (isDown) {
          g_state.contaminateChord("chord", epochNow);
        }
      }
      return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
    }

    case HotkeyId::AltSpace: {
      if (vk == VK_SPACE) {
        if (isDown) {
          if (g_state.isTriggerDown || g_state.swallowNextSpaceUp) {
            // Suppress key autorepeat
            return 1;
          }
          if (g_state.anyAltDown() && !g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.swallowNextSpaceUp = true;
            g_state.handleTriggerDown(monoNow, epochNow);
            return 1;
          }
        } else if (isUp) {
          if (g_state.isTriggerDown || g_state.swallowNextSpaceUp) {
            if (g_state.isTriggerDown) {
              g_state.handleTriggerUp(monoNow, epochNow);
            }
            g_state.swallowNextSpaceUp = false;
            return 1;
          }
        }
        return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
      }

      if (g_state.isTriggerDown) {
        if (isModifierKey) {
          if (g_state.hasDisallowedModifiersForCurrentHotkey()) {
            g_state.contaminateChord("chord", epochNow);
          }
        } else if (isDown) {
          g_state.contaminateChord("chord", epochNow);
        }
      }
      return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
    }
  }

  return CallNextHookEx(g_state.keyboardHook, nCode, wParam, lParam);
}

bool installKeyboardHook() {
  if (g_state.keyboardHook != nullptr) {
    return true;
  }
  g_state.keyboardHook = SetWindowsHookExW(WH_KEYBOARD_LL, LowLevelKeyboardProc, GetModuleHandleW(nullptr), 0);
  return g_state.keyboardHook != nullptr;
}

void uninstallKeyboardHook() {
  if (g_state.keyboardHook != nullptr) {
    UnhookWindowsHookEx(g_state.keyboardHook);
    g_state.keyboardHook = nullptr;
  }
}

void reinstallKeyboardHook(const std::string& reason) {
  g_state.resetTransientState(false);
  uninstallKeyboardHook();
  if (installKeyboardHook()) {
    emitTapReenabled(reason, nowEpochMs());
  }
}

LRESULT CALLBACK HiddenWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_PF_STDIN_CMD: {
      auto* linePtr = reinterpret_cast<std::string*>(lParam);
      if (linePtr != nullptr) {
        const std::string json = *linePtr;
        delete linePtr;

        if (auto cmd = extractJsonString(json, "cmd")) {
          if (*cmd == "quit") {
            PostQuitMessage(0);
          } else if (*cmd == "configure") {
            g_state.applyConfigure(json);
          } else if (*cmd == "set_recording_state") {
            g_state.applyRecordingState(json);
          } else if (*cmd == "check_permissions") {
            emitPermissions("permissions", true, true, nowEpochMs());
          } else if (*cmd == "refresh_taps") {
            reinstallKeyboardHook("wake_reinstall");
          }
        }
      }
      return 0;
    }

    case WM_PF_STDIN_EOF:
      PostQuitMessage(0);
      return 0;

    case WM_POWERBROADCAST:
      if (wParam == PBT_APMRESUMEAUTOMATIC || wParam == PBT_APMRESUMESUSPEND) {
        reinstallKeyboardHook("wake_reinstall");
      }
      return TRUE;

    case WM_TIMER:
      if (wParam == kWatchdogTimerId && g_state.keyboardHook == nullptr) {
        reinstallKeyboardHook("watchdog_reinstall");
      }
      return 0;

    default:
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
}

void stdinReaderLoop(HWND targetHwnd) {
  HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
  if (hIn == nullptr || hIn == INVALID_HANDLE_VALUE) {
    PostMessageW(targetHwnd, WM_PF_STDIN_EOF, 0, 0);
    return;
  }

  std::string buffer;
  char chunk[1024];
  DWORD bytesRead = 0;

  while (ReadFile(hIn, chunk, sizeof(chunk), &bytesRead, nullptr) && bytesRead > 0) {
    buffer.append(chunk, bytesRead);
    size_t nl = buffer.find('\n');
    while (nl != std::string::npos) {
      std::string line = buffer.substr(0, nl);
      buffer.erase(0, nl + 1);
      while (!line.empty() && (line.back() == '\r' || line.back() == ' ' || line.back() == '\t')) {
        line.pop_back();
      }
      if (!line.empty()) {
        auto* heapLine = new std::string(std::move(line));
        if (!PostMessageW(targetHwnd, WM_PF_STDIN_CMD, 0, reinterpret_cast<LPARAM>(heapLine))) {
          delete heapLine;
          return;
        }
      }
      nl = buffer.find('\n');
    }
  }

  PostMessageW(targetHwnd, WM_PF_STDIN_EOF, 0, 0);
}

bool hasCheckOnlyFlag() {
  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv) return false;
  bool found = false;
  for (int i = 1; i < argc; ++i) {
    if (std::wcscmp(argv[i], L"--check-only") == 0) {
      found = true;
      break;
    }
  }
  LocalFree(argv);
  return found;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int) {
  if (hasCheckOnlyFlag()) {
    emitPermissions("permissions", true, true, nowEpochMs());
    return 0;
  }

  const wchar_t* kClassName = L"PitchFlowKeyHookWindowClass";
  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = HiddenWndProc;
  wc.hInstance = hInstance;
  wc.lpszClassName = kClassName;
  RegisterClassExW(&wc);

  // Invisible top-level tool window (NOT HWND_MESSAGE) so it receives WM_POWERBROADCAST on wake.
  HWND hwnd = CreateWindowExW(
      WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      kClassName,
      L"PitchFlowKeyHook",
      WS_POPUP,
      0, 0, 0, 0,
      nullptr,
      nullptr,
      hInstance,
      nullptr);

  if (hwnd == nullptr) {
    emitPermissions("permission_denied", false, false, nowEpochMs());
    return 1;
  }
  g_state.msgHwnd = hwnd;

  if (!installKeyboardHook()) {
    emitPermissions("permission_denied", false, false, nowEpochMs());
    DestroyWindow(hwnd);
    return 1;
  }

  SetTimer(hwnd, kWatchdogTimerId, kWatchdogIntervalMs, nullptr);
  emitReady(g_state.reportedHotkey, nowEpochMs());

  std::thread readerThread(stdinReaderLoop, hwnd);
  readerThread.detach();

  MSG msg = {};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  KillTimer(hwnd, kWatchdogTimerId);
  uninstallKeyboardHook();
  DestroyWindow(hwnd);
  return 0;
}
