export const IPC_CHANNELS = {
  HISTORY_LIST: 'history:list',
  HISTORY_STATS: 'history:stats',
  HISTORY_REMOVE: 'history:remove',
  HISTORY_CLEAR_ALL: 'history:clear-all',
  HISTORY_COPY: 'history:copy',

  DICTIONARY_LIST: 'dictionary:list',
  DICTIONARY_UPSERT: 'dictionary:upsert',
  DICTIONARY_REMOVE: 'dictionary:remove',

  SNIPPETS_LIST: 'snippets:list',
  SNIPPETS_UPSERT: 'snippets:upsert',
  SNIPPETS_REMOVE: 'snippets:remove',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  MODELS_CATALOG: 'models:catalog',
  MODELS_INSTALLED: 'models:installed',
  MODELS_DOWNLOAD: 'models:download',
  MODELS_CANCEL_DOWNLOAD: 'models:cancel-download',
  MODELS_REMOVE: 'models:remove',
  MODELS_PROGRESS_EVENT: 'models:progress',

  SYSTEM_GET_PERMISSIONS: 'system:get-permissions',
  SYSTEM_REQUEST_MICROPHONE: 'system:request-microphone',
  SYSTEM_OPEN_ACCESSIBILITY: 'system:open-accessibility',
  SYSTEM_GET_ENGINE_STATUS: 'system:get-engine-status',
  SYSTEM_START_HOTKEY_TEST: 'system:start-hotkey-test',
  SYSTEM_STOP_HOTKEY_TEST: 'system:stop-hotkey-test',
  SYSTEM_HOTKEY_TEST_EVENT: 'system:hotkey-test-event',
  SYSTEM_INVALIDATE_EVENT: 'events:invalidate',

  PILL_SET_INTERACTIVE: 'pill:set-interactive',
  PILL_HANDSFREE_START: 'pill:handsfree-start',
  PILL_HANDSFREE_CONFIRM: 'pill:handsfree-confirm',
  PILL_HANDSFREE_CANCEL: 'pill:handsfree-cancel',
  PILL_STATE_EVENT: 'pill:state',
  PILL_AUDIO_COMMAND_EVENT: 'pill:audio-command',
  PILL_AUDIO_STATUS: 'pill:audio-status',
  PILL_READY: 'pill:ready',
  PILL_ASR_AUDIO_PORT: 'asr-audio-port',

  E2E_SIMULATE_DICTATION: 'e2e:simulate-dictation',
  E2E_SET_PILL_STATE: 'e2e:set-pill-state',
  E2E_COMPLETE_ONBOARDING: 'e2e:complete-onboarding'
} as const

export type IpcChannelName = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]
