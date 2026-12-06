export { VoiceCallButton } from './VoiceCallButton'
export { VoiceCallProvider } from './VoiceCallContext'
export { useVoiceCall } from './useVoiceCall'
export { StaffVoiceStatusControl, VoiceCallDock } from './VoiceCallDock'
export { computeInboundAudioDelta, probeInboundAudioStats } from './mediaStats'
export {
  VoicePeerClient,
  generateSessionId,
  generateValidPeerId,
  resolveVoicePeerConfig,
} from './peerService'
export {
  WaitingMusicPlayerController,
  shouldPlayCustomerWaitingMusic,
  type WaitingMusicPlaybackStatus,
} from './waitingMusicController'
export {
  WAITING_MUSIC_CONFIG,
  buildVersionedWaitingMusicPath,
  formatAudioDuration,
  formatFileSize,
  formatWaitingMusicError,
  generateWaitingMusicVersionId,
  parseWaitingMusicMetadata,
  sanitizeStorageFileName,
  validateAudioMagicBytes,
  validateWaitingMusicFileBasic,
  type CustomerWaitingMusicConfig,
  type WaitingMusicMetadata,
} from './waitingMusicConfig'
export type {
  AgentCallStatusDoc,
  ConnectionDiagnostics,
  CustomerVoiceCallDoc,
  MediaMetricsPayload,
  StaffCallRoutingDoc,
  VoiceCallStatus,
} from './types'
