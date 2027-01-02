#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <shellapi.h>
#include <uiautomation.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unordered_set>
#include <vector>

namespace {

constexpr ULONG_PTR kPitchFlowSyntheticExtraInfo = 0x50465053;

using GetDpiForWindowFn = UINT(WINAPI*)(HWND);
using SetProcessDpiAwarenessContextFn = BOOL(WINAPI*)(DPI_AWARENESS_CONTEXT);

void enablePerMonitorDpiAwareness() {
  HMODULE user32 = GetModuleHandleW(L"user32.dll");
  if (!user32) return;
  auto fn = reinterpret_cast<SetProcessDpiAwarenessContextFn>(
      GetProcAddress(user32, "SetProcessDpiAwarenessContext"));
  if (fn) {
    fn(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  }
}

double getWindowScaleFactor(HWND hwnd) {
  HMODULE user32 = GetModuleHandleW(L"user32.dll");
  if (user32) {
    auto fn = reinterpret_cast<GetDpiForWindowFn>(GetProcAddress(user32, "GetDpiForWindow"));
    if (fn && hwnd != nullptr) {
      UINT dpi = fn(hwnd);
      if (dpi >= 96 && dpi <= 480) {
        return static_cast<double>(dpi) / 96.0;
      }
    }
  }
  HDC dc = GetDC(nullptr);
  if (dc) {
    int dpi = GetDeviceCaps(dc, LOGPIXELSX);
    ReleaseDC(nullptr, dc);
    if (dpi >= 96 && dpi <= 480) {
      return static_cast<double>(dpi) / 96.0;
    }
  }
  return 1.0;
}

int64_t nowMonotonicMs() {
  return static_cast<int64_t>(GetTickCount64());
}

std::string wideToUtf8(const wchar_t* wstr, int len = -1) {
  if (!wstr || len == 0) return {};
  int needed = WideCharToMultiByte(CP_UTF8, 0, wstr, len, nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wstr, len, out.data(), needed, nullptr, nullptr);
  if (len == -1 && !out.empty() && out.back() == '\0') {
    out.pop_back();
  }
  return out;
}

std::wstring utf8ToWide(const std::string& str) {
  if (str.empty()) return {};
  int needed = MultiByteToWideChar(CP_UTF8, 0, str.data(), static_cast<int>(str.size()), nullptr, 0);
  if (needed <= 0) return {};
  std::wstring out(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, str.data(), static_cast<int>(str.size()), out.data(), needed);
  return out;
}

std::string toLowerAscii(std::string s) {
  for (char& c : s) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  return s;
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

void writeStdoutLine(const std::string& json) {
  HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
  if (hOut == nullptr || hOut == INVALID_HANDLE_VALUE) return;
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

std::string readAllStdin() {
  HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
  if (hIn == nullptr || hIn == INVALID_HANDLE_VALUE) return {};
  std::string result;
  char buf[4096];
  DWORD bytesRead = 0;
  while (ReadFile(hIn, buf, sizeof(buf), &bytesRead, nullptr) && bytesRead > 0) {
    result.append(buf, bytesRead);
  }
  return result;
}

size_t countUtf8CodePoints(const std::string& s) {
  size_t count = 0;
  for (unsigned char c : s) {
    if ((c & 0xC0) != 0x80) {
      ++count;
    }
  }
  return count;
}

struct RectD {
  double x = 0;
  double y = 0;
  double width = 0;
  double height = 0;
  bool valid = false;
};

std::string rectToJson(const RectD& r) {
  if (!r.valid) return "null";
  char buf[160];
  std::snprintf(buf, sizeof(buf), "{\"x\":%.2f,\"y\":%.2f,\"width\":%.2f,\"height\":%.2f}",
                r.x, r.y, r.width, r.height);
  return std::string(buf);
}

struct ProcessInfo {
  DWORD pid = 0;
  std::string exeLower;  // e.g. "code.exe"
  std::string displayName;  // e.g. "Code"
};

ProcessInfo getProcessInfo(DWORD pid) {
  ProcessInfo info;
  info.pid = pid;
  if (pid == 0) return info;

  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) return info;

  wchar_t pathBuf[MAX_PATH * 4];
  DWORD size = static_cast<DWORD>(sizeof(pathBuf) / sizeof(pathBuf[0]));
  if (QueryFullProcessImageNameW(proc, 0, pathBuf, &size) && size > 0) {
    std::wstring full(pathBuf, size);
    size_t slash = full.find_last_of(L"\\/");
    std::wstring base = (slash == std::wstring::npos) ? full : full.substr(slash + 1);
    std::string baseUtf8 = wideToUtf8(base.c_str(), static_cast<int>(base.size()));
    info.exeLower = toLowerAscii(baseUtf8);
    std::string stem = baseUtf8;
    if (stem.size() > 4 && toLowerAscii(stem.substr(stem.size() - 4)) == ".exe") {
      stem.resize(stem.size() - 4);
    }
    info.displayName = stem;
  }
  CloseHandle(proc);
  return info;
}

std::string getWindowTitleUtf8(HWND hwnd) {
  if (!hwnd) return {};
  int len = GetWindowTextLengthW(hwnd);
  if (len <= 0) return {};
  std::wstring buf(static_cast<size_t>(len + 1), L'\0');
  int copied = GetWindowTextW(hwnd, buf.data(), len + 1);
  if (copied <= 0) return {};
  return wideToUtf8(buf.c_str(), copied);
}

std::string getWindowClassUtf8(HWND hwnd) {
  if (!hwnd) return {};
  wchar_t buf[256];
  int len = GetClassNameW(hwnd, buf, 256);
  if (len <= 0) return {};
  return wideToUtf8(buf, len);
}

bool isKnownTerminalExe(const std::string& exeLower) {
  static const std::unordered_set<std::string> kTerminals = {
      "windowsterminal.exe", "wt.exe", "cmd.exe", "powershell.exe", "pwsh.exe",
      "alacritty.exe", "wezterm-gui.exe", "mintty.exe", "conemu64.exe", "conemu.exe",
      "hyper.exe", "kitty.exe", "tabby.exe", "wsl.exe"
  };
  return kTerminals.count(exeLower) > 0;
}

bool isDesktopOrShellClass(const std::string& className) {
  return className == "Progman" || className == "WorkerW" || className == "Shell_TrayWnd" ||
         className == "Shell_SecondaryTrayWnd" || className == "NotifyIconOverflowWindow";
}

struct ContextResult {
  bool ok = false;
  ProcessInfo app;
  std::string windowTitle;
  RectD windowFrame;
  RectD caret;
  std::string caretSource = "none";
  bool isEditable = false;
  bool isSecureField = false;
  std::string nearbyText;
};

struct ComGuard {
  bool initialized = false;
  ComGuard() {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    initialized = SUCCEEDED(hr);
  }
  ~ComGuard() {
    if (initialized) {
      CoUninitialize();
    }
  }
};

RectD rectFromPhysical(double left, double top, double width, double height, double scale) {
  RectD r;
  if (scale <= 0) scale = 1.0;
  if (width >= 0 && height >= 0 && std::isfinite(left) && std::isfinite(top) &&
      std::isfinite(width) && std::isfinite(height)) {
    r.x = left / scale;
    r.y = top / scale;
    r.width = width / scale;
    r.height = height / scale;
    r.valid = true;
  }
  return r;
}

ContextResult inspectForegroundContext() {
  ContextResult res;
  HWND fg = GetForegroundWindow();
  if (!fg) {
    return res;
  }

  DWORD pid = 0;
  DWORD threadId = GetWindowThreadProcessId(fg, &pid);
  res.ok = true;
  res.app = getProcessInfo(pid);
  res.windowTitle = getWindowTitleUtf8(fg);
  const std::string fgClass = getWindowClassUtf8(fg);
  const double scale = getWindowScaleFactor(fg);

  RECT winRect = {};
  if (GetWindowRect(fg, &winRect)) {
    res.windowFrame = rectFromPhysical(
        winRect.left,
        winRect.top,
        std::max<long>(0, winRect.right - winRect.left),
        std::max<long>(0, winRect.bottom - winRect.top),
        scale);
  }

  if (isDesktopOrShellClass(fgClass)) {
    res.isEditable = false;
    return res;
  }

  // 1. Check classic Win32 GUI caret via GetGUIThreadInfo
  GUITHREADINFO gti = {};
  gti.cbSize = sizeof(gti);
  bool hasGuiCaret = false;
  RectD guiCaretRect;
  if (threadId != 0 && GetGUIThreadInfo(threadId, &gti)) {
    if (gti.hwndCaret != nullptr) {
      POINT pt = {gti.rcCaret.left, gti.rcCaret.top};
      if (ClientToScreen(gti.hwndCaret, &pt)) {
        double w = std::max<double>(2.0, static_cast<double>(gti.rcCaret.right - gti.rcCaret.left));
        double h = std::max<double>(14.0, static_cast<double>(gti.rcCaret.bottom - gti.rcCaret.top));
        guiCaretRect = rectFromPhysical(pt.x, pt.y, w, h, scale);
        hasGuiCaret = true;
        res.isEditable = true;
      }
    }
  }

  // 2. Inspect focused element with Windows UI Automation
  IUIAutomation* uia = nullptr;
  HRESULT hr = CoCreateInstance(
      CLSID_CUIAutomation, nullptr, CLSCTX_INPROC_SERVER, IID_IUIAutomation,
      reinterpret_cast<void**>(&uia));

  if (SUCCEEDED(hr) && uia != nullptr) {
    IUIAutomationElement* focused = nullptr;
    if (SUCCEEDED(uia->GetFocusedElement(&focused)) && focused != nullptr) {
      BOOL isPassword = FALSE;
      if (SUCCEEDED(focused->get_CurrentIsPassword(&isPassword)) && isPassword) {
        res.isSecureField = true;
      }

      BOOL isEnabled = TRUE;
      focused->get_CurrentIsEnabled(&isEnabled);

      CONTROLTYPEID ctrlType = 0;
      focused->get_CurrentControlType(&ctrlType);

      // Value pattern check (Edit / ComboBox / etc.)
      VARIANT varValAvail;
      VariantInit(&varValAvail);
      bool valueAvail = false;
      if (SUCCEEDED(focused->GetCurrentPropertyValue(UIA_IsValuePatternAvailablePropertyId, &varValAvail))) {
        valueAvail = (varValAvail.vt == VT_BOOL && varValAvail.boolVal == VARIANT_TRUE);
        VariantClear(&varValAvail);
      }

      bool valueReadOnly = false;
      if (valueAvail) {
        VARIANT varRo;
        VariantInit(&varRo);
        if (SUCCEEDED(focused->GetCurrentPropertyValue(UIA_ValueIsReadOnlyPropertyId, &varRo))) {
          valueReadOnly = (varRo.vt == VT_BOOL && varRo.boolVal == VARIANT_TRUE);
          VariantClear(&varRo);
        }
      }

      // TextEdit / Text pattern check (Electron, Chrome, Word, Notepad Win11, VS Code)
      VARIANT varTextEdit;
      VariantInit(&varTextEdit);
      bool textEditAvail = false;
      if (SUCCEEDED(focused->GetCurrentPropertyValue(UIA_IsTextEditPatternAvailablePropertyId, &varTextEdit))) {
        textEditAvail = (varTextEdit.vt == VT_BOOL && varTextEdit.boolVal == VARIANT_TRUE);
        VariantClear(&varTextEdit);
      }

      VARIANT varText;
      VariantInit(&varText);
      bool textAvail = false;
      if (SUCCEEDED(focused->GetCurrentPropertyValue(UIA_IsTextPatternAvailablePropertyId, &varText))) {
        textAvail = (varText.vt == VT_BOOL && varText.boolVal == VARIANT_TRUE);
        VariantClear(&varText);
      }

      if (isEnabled) {
        if (textEditAvail) {
          res.isEditable = true;
        } else if (ctrlType == UIA_EditControlTypeId && !valueReadOnly) {
          res.isEditable = true;
        } else if (ctrlType == UIA_DocumentControlTypeId && !valueReadOnly) {
          res.isEditable = true;
        } else if (valueAvail && !valueReadOnly &&
                   (ctrlType == UIA_ComboBoxControlTypeId || ctrlType == UIA_CustomControlTypeId ||
                    ctrlType == UIA_PaneControlTypeId)) {
          res.isEditable = true;
        } else if (textAvail && !valueReadOnly &&
                   (ctrlType == UIA_EditControlTypeId || ctrlType == UIA_DocumentControlTypeId ||
                    ctrlType == UIA_CustomControlTypeId)) {
          res.isEditable = true;
        }
      }

      // If value is explicitly read-only on an Edit/Document control (and not a terminal), respect it.
      if (valueAvail && valueReadOnly && !hasGuiCaret && !isKnownTerminalExe(res.app.exeLower)) {
        res.isEditable = false;
      }

      // Extract caret bounding rect + nearby text via TextPattern
      if (textAvail) {
        IUIAutomationTextPattern* textPattern = nullptr;
        if (SUCCEEDED(focused->GetCurrentPatternAs(
                UIA_TextPatternId, IID_IUIAutomationTextPattern,
                reinterpret_cast<void**>(&textPattern))) &&
            textPattern != nullptr) {
          IUIAutomationTextRangeArray* selArr = nullptr;
          if (SUCCEEDED(textPattern->GetSelection(&selArr)) && selArr != nullptr) {
            int selLen = 0;
            if (SUCCEEDED(selArr->get_Length(&selLen)) && selLen > 0) {
              IUIAutomationTextRange* range = nullptr;
              if (SUCCEEDED(selArr->GetElement(0, &range)) && range != nullptr) {
                SAFEARRAY* rects = nullptr;
                if (SUCCEEDED(range->GetBoundingRectangles(&rects)) && rects != nullptr) {
                  LONG lBound = 0, uBound = -1;
                  if (SUCCEEDED(SafeArrayGetLBound(rects, 1, &lBound)) &&
                      SUCCEEDED(SafeArrayGetUBound(rects, 1, &uBound)) &&
                      (uBound - lBound + 1) >= 4) {
                    double* data = nullptr;
                    if (SUCCEEDED(SafeArrayAccessData(rects, reinterpret_cast<void**>(&data))) && data) {
                      double rx = data[0];
                      double ry = data[1];
                      double rw = std::max<double>(2.0, data[2]);
                      double rh = std::max<double>(14.0, data[3]);
                      if (rw > 0 && rh > 0 && (rx != 0 || ry != 0)) {
                        res.caret = rectFromPhysical(rx, ry, rw, rh, scale);
                        res.caretSource = "range";
                      }
                      SafeArrayUnaccessData(rects);
                    }
                  }
                  SafeArrayDestroy(rects);
                }

                // Read nearby context text (only if not password)
                if (!res.isSecureField && res.isEditable) {
                  IUIAutomationTextRange* cloned = nullptr;
                  if (SUCCEEDED(range->Clone(&cloned)) && cloned != nullptr) {
                    int moved = 0;
                    cloned->MoveEndpointByUnit(TextPatternRangeEndpoint_Start, TextUnit_Character, -240, &moved);
                    cloned->MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Character, 80, &moved);
                    BSTR bText = nullptr;
                    if (SUCCEEDED(cloned->GetText(500, &bText)) && bText != nullptr) {
                      res.nearbyText = wideToUtf8(bText, static_cast<int>(SysStringLen(bText)));
                      SysFreeString(bText);
                    }
                    cloned->Release();
                  }
                }
                range->Release();
              }
            }
            selArr->Release();
          }
          textPattern->Release();
        }
      }

      // Fallback nearby text from ValuePattern if empty
      if (res.nearbyText.empty() && !res.isSecureField && res.isEditable && valueAvail) {
        IUIAutomationValuePattern* valPattern = nullptr;
        if (SUCCEEDED(focused->GetCurrentPatternAs(
                UIA_ValuePatternId, IID_IUIAutomationValuePattern,
                reinterpret_cast<void**>(&valPattern))) &&
            valPattern != nullptr) {
          BSTR bVal = nullptr;
          if (SUCCEEDED(valPattern->get_CurrentValue(&bVal)) && bVal != nullptr) {
            std::string full = wideToUtf8(bVal, static_cast<int>(SysStringLen(bVal)));
            SysFreeString(bVal);
            if (full.size() > 500) {
              full = full.substr(full.size() - 500);
            }
            res.nearbyText = std::move(full);
          }
          valPattern->Release();
        }
      }

      // Fallback caret from GUIThreadInfo or focused element bounding rect
      if (!res.caret.valid && hasGuiCaret) {
        res.caret = guiCaretRect;
        res.caretSource = "marker";
      } else if (!res.caret.valid && res.isEditable) {
        RECT elRect = {};
        if (SUCCEEDED(focused->get_CurrentBoundingRectangle(&elRect))) {
          long w = elRect.right - elRect.left;
          long h = elRect.bottom - elRect.top;
          if (w > 0 && h > 0) {
            res.caret = rectFromPhysical(elRect.left, elRect.top, w, h, scale);
            res.caretSource = "element";
          }
        }
      }

      focused->Release();
    }
    uia->Release();
  }

  // Terminals often don't expose Edit/ValuePattern via UIA; trust focus when terminal is foreground.
  if (!res.isEditable && isKnownTerminalExe(res.app.exeLower)) {
    res.isEditable = true;
    if (!res.caret.valid && hasGuiCaret) {
      res.caret = guiCaretRect;
      res.caretSource = "marker";
    }
  }

  return res;
}

struct ClipboardItem {
  UINT format = 0;
  std::vector<uint8_t> bytes;
};

bool openClipboardWithRetry() {
  for (int i = 0; i < 15; ++i) {
    if (OpenClipboard(nullptr)) return true;
    Sleep(10);
  }
  return false;
}

std::vector<ClipboardItem> snapshotClipboard() {
  std::vector<ClipboardItem> items;
  if (!openClipboardWithRetry()) return items;

  UINT fmt = 0;
  while ((fmt = EnumClipboardFormats(fmt)) != 0) {
    // Only snapshot standard global-memory formats (skip GDI handles like CF_BITMAP/CF_ENHMETAFILE
    // and synthetic history-exclusion markers).
    if (fmt == CF_BITMAP || fmt == CF_METAFILEPICT || fmt == CF_ENHMETAFILE ||
        fmt == CF_PALETTE || fmt == CF_DSPBITMAP || fmt == CF_DSPMETAFILEPICT ||
        fmt == CF_DSPENHMETAFILE) {
      continue;
    }
    HANDLE hData = GetClipboardData(fmt);
    if (!hData) continue;
    SIZE_T sz = GlobalSize(hData);
    if (sz == 0 || sz > 32 * 1024 * 1024) continue;
    void* ptr = GlobalLock(hData);
    if (!ptr) continue;
    ClipboardItem item;
    item.format = fmt;
    item.bytes.resize(sz);
    std::memcpy(item.bytes.data(), ptr, sz);
    GlobalUnlock(hData);
    items.push_back(std::move(item));
  }

  CloseClipboard();
  return items;
}

void setClipboardDwordFormat(const wchar_t* formatName, DWORD value) {
  UINT fmt = RegisterClipboardFormatW(formatName);
  if (fmt == 0) return;
  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
  if (!hMem) return;
  void* ptr = GlobalLock(hMem);
  if (ptr) {
    std::memcpy(ptr, &value, sizeof(DWORD));
    GlobalUnlock(hMem);
    if (!SetClipboardData(fmt, hMem)) {
      GlobalFree(hMem);
    }
  } else {
    GlobalFree(hMem);
  }
}

bool writeUtf8ToClipboard(const std::string& utf8, bool excludeFromHistory) {
  std::wstring wide = utf8ToWide(utf8);
  size_t byteLen = (wide.size() + 1) * sizeof(wchar_t);

  if (!openClipboardWithRetry()) return false;
  EmptyClipboard();

  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, byteLen);
  if (!hMem) {
    CloseClipboard();
    return false;
  }
  void* ptr = GlobalLock(hMem);
  if (!ptr) {
    GlobalFree(hMem);
    CloseClipboard();
    return false;
  }
  std::memcpy(ptr, wide.c_str(), byteLen);
  GlobalUnlock(hMem);

  bool ok = (SetClipboardData(CF_UNICODETEXT, hMem) != nullptr);
  if (!ok) {
    GlobalFree(hMem);
  } else if (excludeFromHistory) {
    // Prevent temporary dictation paste from polluting Windows Win+V Clipboard History or Cloud Sync.
    setClipboardDwordFormat(L"ExcludeClipboardContentFromMonitorProcessing", 0);
    setClipboardDwordFormat(L"CanIncludeInClipboardHistory", 0);
    setClipboardDwordFormat(L"CanUploadToCloudClipboard", 0);
  }

  CloseClipboard();
  return ok;
}

void restoreClipboardSnapshot(const std::vector<ClipboardItem>& items) {
  if (!openClipboardWithRetry()) return;
  EmptyClipboard();
  for (const auto& item : items) {
    if (item.bytes.empty()) continue;
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, item.bytes.size());
    if (!hMem) continue;
    void* ptr = GlobalLock(hMem);
    if (!ptr) {
      GlobalFree(hMem);
      continue;
    }
    std::memcpy(ptr, item.bytes.data(), item.bytes.size());
    GlobalUnlock(hMem);
    if (!SetClipboardData(item.format, hMem)) {
      GlobalFree(hMem);
    }
  }
  CloseClipboard();
}

void waitForPhysicalModifiersToClear(int maxWaitMs) {
  const int64_t deadline = nowMonotonicMs() + maxWaitMs;
  const SHORT vks[] = {VK_LMENU, VK_RMENU, VK_LCONTROL, VK_RCONTROL, VK_LSHIFT, VK_RSHIFT, VK_LWIN, VK_RWIN};
  while (nowMonotonicMs() < deadline) {
    bool anyDown = false;
    for (SHORT vk : vks) {
      if ((GetAsyncKeyState(vk) & 0x8000) != 0) {
        anyDown = true;
        break;
      }
    }
    if (!anyDown) return;
    Sleep(10);
  }
}

void sendCtrlV() {
  INPUT inputs[4] = {};
  inputs[0].type = INPUT_KEYBOARD;
  inputs[0].ki.wVk = VK_CONTROL;
  inputs[0].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;

  inputs[1].type = INPUT_KEYBOARD;
  inputs[1].ki.wVk = 'V';
  inputs[1].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;

  inputs[2].type = INPUT_KEYBOARD;
  inputs[2].ki.wVk = 'V';
  inputs[2].ki.dwFlags = KEYEVENTF_KEYUP;
  inputs[2].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;

  inputs[3].type = INPUT_KEYBOARD;
  inputs[3].ki.wVk = VK_CONTROL;
  inputs[3].ki.dwFlags = KEYEVENTF_KEYUP;
  inputs[3].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;

  SendInput(4, inputs, sizeof(INPUT));
}

void injectViaUnicodeTyping(const std::string& utf8, int keyDelayUs) {
  std::wstring wide = utf8ToWide(utf8);
  const DWORD sleepMs = keyDelayUs > 0 ? static_cast<DWORD>(std::max(1, keyDelayUs / 1000)) : 0;

  for (wchar_t ch : wide) {
    if (ch == L'\r') continue;
    INPUT pair[2] = {};
    if (ch == L'\n') {
      pair[0].type = INPUT_KEYBOARD;
      pair[0].ki.wVk = VK_RETURN;
      pair[0].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
      pair[1].type = INPUT_KEYBOARD;
      pair[1].ki.wVk = VK_RETURN;
      pair[1].ki.dwFlags = KEYEVENTF_KEYUP;
      pair[1].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
    } else {
      pair[0].type = INPUT_KEYBOARD;
      pair[0].ki.wScan = static_cast<WORD>(ch);
      pair[0].ki.dwFlags = KEYEVENTF_UNICODE;
      pair[0].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
      pair[1].type = INPUT_KEYBOARD;
      pair[1].ki.wScan = static_cast<WORD>(ch);
      pair[1].ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
      pair[1].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
    }
    SendInput(2, pair, sizeof(INPUT));
    if (sleepMs > 0) {
      Sleep(sleepMs);
    }
  }
}

void ensureTargetPidFocused(DWORD targetPid) {
  if (targetPid == 0) return;
  HWND fg = GetForegroundWindow();
  DWORD fgPid = 0;
  if (fg) {
    GetWindowThreadProcessId(fg, &fgPid);
    if (fgPid == targetPid) return;
  }

  // Only re-focus if foreground is currently PitchFlow itself.
  ProcessInfo fgInfo = getProcessInfo(fgPid);
  if (fgInfo.exeLower != "pitchflow.exe" && fgInfo.exeLower != "electron.exe") {
    return;
  }

  struct FindCtx {
    DWORD pid;
    HWND found;
  } ctx = {targetPid, nullptr};

  EnumWindows(
      [](HWND hwnd, LPARAM lp) -> BOOL {
        auto* c = reinterpret_cast<FindCtx*>(lp);
        if (!IsWindowVisible(hwnd)) return TRUE;
        DWORD wpid = 0;
        GetWindowThreadProcessId(hwnd, &wpid);
        if (wpid == c->pid && GetWindow(hwnd, GW_OWNER) == nullptr) {
          c->found = hwnd;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&ctx));

  if (ctx.found != nullptr) {
    SetForegroundWindow(ctx.found);
    Sleep(30);
  }
}

int runContext() {
  ComGuard com;
  ContextResult ctx = inspectForegroundContext();

  std::string appJson = "null";
  if (ctx.ok && ctx.app.pid != 0) {
    appJson = "{\"bundleId\":\"" + jsonEscape(ctx.app.exeLower) +
              "\",\"name\":\"" + jsonEscape(ctx.app.displayName.empty() ? ctx.app.exeLower : ctx.app.displayName) +
              "\",\"pid\":" + std::to_string(ctx.app.pid) + "}";
  }

  std::string titleJson = ctx.windowTitle.empty() ? "null" : ("\"" + jsonEscape(ctx.windowTitle) + "\"");
  std::string nearbyJson = ctx.nearbyText.empty() ? "null" : ("\"" + jsonEscape(ctx.nearbyText) + "\"");

  std::string out = "{\"ok\":" + std::string(ctx.ok ? "true" : "false") +
                    ",\"accessibility\":true" +
                    ",\"app\":" + appJson +
                    ",\"windowTitle\":" + titleJson +
                    ",\"windowFrame\":" + rectToJson(ctx.windowFrame) +
                    ",\"caret\":" + rectToJson(ctx.caret) +
                    ",\"caretSource\":\"" + jsonEscape(ctx.caretSource) + "\"" +
                    ",\"isEditable\":" + (ctx.isEditable ? "true" : "false") +
                    ",\"isSecureField\":" + (ctx.isSecureField ? "true" : "false") +
                    ",\"nearbyText\":" + nearbyJson + "}";
  writeStdoutLine(out);
  return 0;
}

int runInject(const std::vector<std::string>& args) {
  std::string mode = "auto";
  int restoreDelayMs = 450;
  int keyDelayUs = 1500;
  DWORD targetPid = 0;

  for (size_t i = 0; i < args.size(); ++i) {
    const std::string& arg = args[i];
    if (arg == "--mode" && i + 1 < args.size()) {
      mode = args[++i];
    } else if (arg.rfind("--mode=", 0) == 0) {
      mode = arg.substr(7);
    } else if (arg == "--restore-delay-ms" && i + 1 < args.size()) {
      restoreDelayMs = std::max(0, std::atoi(args[++i].c_str()));
    } else if (arg.rfind("--restore-delay-ms=", 0) == 0) {
      restoreDelayMs = std::max(0, std::atoi(arg.substr(19).c_str()));
    } else if (arg == "--type-threshold" && i + 1 < args.size()) {
      ++i;  // accepted for CLI parity with macOS helper
    } else if (arg.rfind("--type-threshold=", 0) == 0) {
      // accepted for CLI parity
    } else if (arg == "--key-delay-us" && i + 1 < args.size()) {
      keyDelayUs = std::max(0, std::atoi(args[++i].c_str()));
    } else if (arg.rfind("--key-delay-us=", 0) == 0) {
      keyDelayUs = std::max(0, std::atoi(arg.substr(15).c_str()));
    } else if (arg == "--target-pid" && i + 1 < args.size()) {
      targetPid = static_cast<DWORD>(std::strtoul(args[++i].c_str(), nullptr, 10));
    } else if (arg.rfind("--target-pid=", 0) == 0) {
      targetPid = static_cast<DWORD>(std::strtoul(arg.substr(13).c_str(), nullptr, 10));
    }
  }

  if (mode != "auto" && mode != "paste" && mode != "type") {
    writeStdoutLine("{\"ok\":false,\"error\":\"invalid_mode\"}");
    return 2;
  }

  const int64_t startMs = nowMonotonicMs();
  std::string text = readAllStdin();
  if (text.empty()) {
    writeStdoutLine("{\"ok\":true,\"method\":\"none\",\"chars\":0}");
    return 0;
  }
  const size_t charCount = countUtf8CodePoints(text);

  ComGuard com;
  ensureTargetPidFocused(targetPid);
  waitForPhysicalModifiersToClear(140);

  ContextResult ctx = inspectForegroundContext();
  if (!ctx.ok || !ctx.isEditable) {
    // No editable field focused -> copy to clipboard cleanly so user can Ctrl+V.
    writeUtf8ToClipboard(text, false);
    const int64_t elapsedMs = std::max<int64_t>(0, nowMonotonicMs() - startMs);
    writeStdoutLine("{\"ok\":false,\"method\":\"clipboard_fallback\",\"chars\":" +
                    std::to_string(charCount) +
                    ",\"reason\":\"no_editable_target\",\"elapsedMs\":" +
                    std::to_string(elapsedMs) + "}");
    return 0;
  }

  const std::string chosenMethod = (mode == "auto") ? "paste" : mode;
  if (chosenMethod == "type") {
    injectViaUnicodeTyping(text, keyDelayUs);
    const int64_t elapsedMs = std::max<int64_t>(0, nowMonotonicMs() - startMs);
    writeStdoutLine("{\"ok\":true,\"method\":\"type\",\"chars\":" + std::to_string(charCount) +
                    ",\"restoredClipboard\":false,\"elapsedMs\":" + std::to_string(elapsedMs) + "}");
    return 0;
  }

  // Clipboard-preserving paste via Ctrl+V
  std::vector<ClipboardItem> savedClipboard = snapshotClipboard();
  if (!writeUtf8ToClipboard(text, true)) {
    const int64_t elapsedMs = std::max<int64_t>(0, nowMonotonicMs() - startMs);
    writeStdoutLine("{\"ok\":false,\"method\":\"none\",\"chars\":0,\"reason\":\"clipboard_write_failed\",\"elapsedMs\":" +
                    std::to_string(elapsedMs) + "}");
    return 1;
  }

  const DWORD seqAfterWrite = GetClipboardSequenceNumber();
  Sleep(15);
  sendCtrlV();

  const int64_t elapsedMs = std::max<int64_t>(0, nowMonotonicMs() - startMs);
  // Immediately flush JSON so Electron resolves while clipboard restores in background.
  writeStdoutLine("{\"ok\":true,\"method\":\"paste\",\"chars\":" + std::to_string(charCount) +
                  ",\"restoredClipboard\":true,\"elapsedMs\":" + std::to_string(elapsedMs) + "}");

  if (restoreDelayMs > 0) {
    Sleep(static_cast<DWORD>(restoreDelayMs));
  }
  if (GetClipboardSequenceNumber() == seqAfterWrite) {
    restoreClipboardSnapshot(savedClipboard);
  }
  return 0;
}

int runRollback(const std::vector<std::string>& args) {
  int count = 0;
  for (size_t i = 0; i < args.size(); ++i) {
    const std::string& arg = args[i];
    if (arg == "--count" && i + 1 < args.size()) {
      count = std::atoi(args[++i].c_str());
    } else if (arg.rfind("--count=", 0) == 0) {
      count = std::atoi(arg.substr(8).c_str());
    }
  }

  if (count < 1 || count > 250) {
    writeStdoutLine("{\"ok\":false,\"deleted\":0,\"reason\":\"invalid_count\"}");
    return 2;
  }

  waitForPhysicalModifiersToClear(100);
  for (int i = 0; i < count; ++i) {
    INPUT pair[2] = {};
    pair[0].type = INPUT_KEYBOARD;
    pair[0].ki.wVk = VK_BACK;
    pair[0].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
    pair[1].type = INPUT_KEYBOARD;
    pair[1].ki.wVk = VK_BACK;
    pair[1].ki.dwFlags = KEYEVENTF_KEYUP;
    pair[1].ki.dwExtraInfo = kPitchFlowSyntheticExtraInfo;
    SendInput(2, pair, sizeof(INPUT));
    Sleep(2);
  }

  writeStdoutLine("{\"ok\":true,\"deleted\":" + std::to_string(count) + "}");
  return 0;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  enablePerMonitorDpiAwareness();

  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  std::vector<std::string> args;
  if (argv) {
    for (int i = 1; i < argc; ++i) {
      args.push_back(wideToUtf8(argv[i]));
    }
    LocalFree(argv);
  }

  if (args.empty()) {
    writeStdoutLine("{\"ok\":false,\"error\":\"missing_command\"}");
    return 2;
  }

  const std::string cmd = args[0];
  std::vector<std::string> rest(args.begin() + 1, args.end());

  if (cmd == "context") {
    return runContext();
  }
  if (cmd == "inject") {
    return runInject(rest);
  }
  if (cmd == "rollback") {
    return runRollback(rest);
  }

  writeStdoutLine("{\"ok\":false,\"error\":\"unknown_command\"}");
  return 2;
}
