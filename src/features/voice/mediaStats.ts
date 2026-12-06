import type { MediaMetricsPayload } from './types'

export interface InboundAudioSample {
  reportId: string
  bytesReceived: number
  packetsReceived: number
}

/**
 * Pure 2-sample comparison of WebRTC `inbound-rtp` audio reports matched by `report.id`.
 * NOTE: `rtp_flowing` (bytesDelta > 0 || packetsDelta > 0) proves inbound audio RTP packets
 * were received by the browser's WebRTC stack; it does NOT claim physical speaker audio output.
 */
export function computeInboundAudioDelta(
  sample1: ReadonlyMap<string, InboundAudioSample>,
  sample2: ReadonlyMap<string, InboundAudioSample>,
  sampleWindowMs: number,
): MediaMetricsPayload {
  if (sample2.size === 0) {
    return {
      reportId: null,
      bytesDelta: 0,
      packetsDelta: 0,
      sampleWindowMs,
      probeStatus: 'missing_report',
    }
  }

  let sawCounterReset = false
  let resetReportId: string | null = null
  let bestReportId: string | null = null
  let bestBytesDelta = 0
  let bestPacketsDelta = 0

  for (const [id, second] of sample2.entries()) {
    const first = sample1.get(id)
    if (!first) {
      // Report appeared during sample window (never cross-subtract another report.id)
      if (second.bytesReceived > 0 || second.packetsReceived > 0) {
        if (second.bytesReceived >= bestBytesDelta) {
          bestReportId = id
          bestBytesDelta = second.bytesReceived
          bestPacketsDelta = second.packetsReceived
        }
      }
      continue
    }

    if (
      second.bytesReceived < first.bytesReceived ||
      second.packetsReceived < first.packetsReceived
    ) {
      sawCounterReset = true
      resetReportId = id
      continue
    }

    const bytesDelta = second.bytesReceived - first.bytesReceived
    const packetsDelta = second.packetsReceived - first.packetsReceived
    if (bytesDelta >= bestBytesDelta) {
      bestReportId = id
      bestBytesDelta = bytesDelta
      bestPacketsDelta = packetsDelta
    }
  }

  if (bestBytesDelta > 0 || bestPacketsDelta > 0) {
    return {
      reportId: bestReportId,
      bytesDelta: bestBytesDelta,
      packetsDelta: bestPacketsDelta,
      sampleWindowMs,
      probeStatus: 'rtp_flowing',
    }
  }

  if (sawCounterReset) {
    return {
      reportId: resetReportId,
      bytesDelta: 0,
      packetsDelta: 0,
      sampleWindowMs,
      probeStatus: 'counter_reset',
    }
  }

  const firstId = sample2.keys().next().value ?? null
  return {
    reportId: firstId,
    bytesDelta: 0,
    packetsDelta: 0,
    sampleWindowMs,
    probeStatus: 'no_delta',
  }
}

async function readInboundAudioSamples(
  pc: RTCPeerConnection,
): Promise<Map<string, InboundAudioSample>> {
  const result = new Map<string, InboundAudioSample>()
  const stats = await pc.getStats()
  stats.forEach((rawReport) => {
    const report = rawReport as Record<string, unknown>
    if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
      const id = typeof report.id === 'string' ? report.id : ''
      if (!id) return
      const bytesReceived =
        typeof report.bytesReceived === 'number' && Number.isFinite(report.bytesReceived)
          ? Math.max(0, Math.floor(report.bytesReceived))
          : 0
      const packetsReceived =
        typeof report.packetsReceived === 'number' && Number.isFinite(report.packetsReceived)
          ? Math.max(0, Math.floor(report.packetsReceived))
          : 0
      result.set(id, { reportId: id, bytesReceived, packetsReceived })
    }
  })
  return result
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

function isPeerConnectionClosed(pc: RTCPeerConnection | null | undefined): boolean {
  if (!pc) return true
  return pc.connectionState === 'closed' || pc.signalingState === 'closed'
}

/**
 * Takes two `RTCPeerConnection.getStats()` snapshots separated by ~1500ms,
 * matching `inbound-rtp` audio reports by `report.id` while safely handling
 * closed PeerConnections, counter resets, missing reports, and zero delta.
 */
export async function probeInboundAudioStats(
  pc: RTCPeerConnection | null | undefined,
  options: { sampleWindowMs?: number; signal?: AbortSignal } = {},
): Promise<MediaMetricsPayload> {
  const sampleWindowMs = options.sampleWindowMs ?? 1500
  if (!pc || isPeerConnectionClosed(pc)) {
    return {
      reportId: null,
      bytesDelta: 0,
      packetsDelta: 0,
      sampleWindowMs: 0,
      probeStatus: 'pc_closed',
    }
  }

  try {
    const t1 = Date.now()
    const sample1 = await readInboundAudioSamples(pc)
    await sleep(sampleWindowMs, options.signal)

    if (options.signal?.aborted || isPeerConnectionClosed(pc)) {
      return {
        reportId: null,
        bytesDelta: 0,
        packetsDelta: 0,
        sampleWindowMs: Math.max(0, Date.now() - t1),
        probeStatus: 'pc_closed',
      }
    }

    const sample2 = await readInboundAudioSamples(pc)
    const elapsedMs = Math.max(0, Date.now() - t1)
    return computeInboundAudioDelta(sample1, sample2, elapsedMs)
  } catch {
    return {
      reportId: null,
      bytesDelta: 0,
      packetsDelta: 0,
      sampleWindowMs: 0,
      probeStatus: 'pc_closed',
    }
  }
}
