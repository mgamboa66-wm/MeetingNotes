export const queryKeys = {
  health: ['api-health'] as const,
  diagnostics: ['debug-diagnostics'] as const,
  capture: (captureId: string) => ['capture', captureId] as const,
  failedCaptures: ['failed-captures'] as const,
  meetings: ['meetings'] as const,
  meeting: (meetingId: string) => ['meeting', meetingId] as const,
}
