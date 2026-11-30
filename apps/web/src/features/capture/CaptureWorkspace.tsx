import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, describeApiError } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/queryKeys'
import type { CaptureState, MeetingDetails, OutputLanguage } from '../../shared/api/schemas'
import { cancelCapture as cancelCaptureRequest, getCapture, processCapture, startCapture, stopCapture } from './api'
import { CapturePanel } from './CapturePanel'
import { FailedCapturesPanel } from './FailedCapturesPanel'

const activeCaptureStorageKey = 'meetingnotes.active-capture-id'
const activelyPolling = new Set(['starting', 'capturing', 'stopping'])
const processingStatuses = new Set(['transcribing', 'summarizing'])

function readActiveCaptureId() {
  try {
    return window.sessionStorage.getItem(activeCaptureStorageKey)
  } catch {
    return null
  }
}

function failureMessage(capture: CaptureState) {
  return describeApiError(new ApiError(0, capture.failureCode ?? 'PROCESSING_FAILED'))
}

interface CaptureWorkspaceProps {
  onNotify: (message: string) => void
  onMeetingCompleted: (meetingId: string, meeting?: MeetingDetails) => void
}

export function CaptureWorkspace({ onNotify, onMeetingCompleted }: CaptureWorkspaceProps) {
  const queryClient = useQueryClient()
  const [activeCaptureId, setActiveCaptureId] = useState<string | null>(readActiveCaptureId)
  const [title, setTitle] = useState('')
  const [language, setLanguage] = useState<OutputLanguage>('es')
  const [operationError, setOperationError] = useState<string | null>(null)
  const [cancelRequestedCaptureId, setCancelRequestedCaptureId] = useState<string | null>(null)

  function rememberCapture(captureId: string | null) {
    setActiveCaptureId(captureId)
    try {
      if (captureId) window.sessionStorage.setItem(activeCaptureStorageKey, captureId)
      else window.sessionStorage.removeItem(activeCaptureStorageKey)
    } catch {
      // The API remains the source of truth; session storage only restores this tab's capture reference.
    }
  }

  const captureQuery = useQuery({
    queryKey: queryKeys.capture(activeCaptureId ?? 'none'),
    queryFn: () => getCapture(activeCaptureId as string),
    enabled: activeCaptureId !== null,
    retry: false,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      const failedFetches = query.state.fetchFailureCount
      if (failedFetches > 0 || !status) return Math.min(1200 * 2 ** Math.min(failedFetches, 3), 9600)
      if (activelyPolling.has(status)) return status === 'capturing' ? 1000 : 1200
      if (processingStatuses.has(status)) {
        const completedPolls = Math.max(0, query.state.dataUpdateCount - 1)
        return Math.min(1800 * 2 ** Math.min(completedPolls, 2), 7200)
      }
      return false
    },
  })

  const startMutation = useMutation({ mutationFn: startCapture })
  const stopMutation = useMutation({ mutationFn: stopCapture })
  const cancelMutation = useMutation({ mutationFn: cancelCaptureRequest })
  const processMutation = useMutation({ mutationFn: processCapture })
  const capture = captureQuery.data
  const captureIsBusy = capture ? activelyPolling.has(capture.status) || processingStatuses.has(capture.status) || capture.status === 'ready' : false

  useEffect(() => {
    if (capture?.status === 'failed' && capture.captureId === activeCaptureId) {
      rememberCapture(null)
      setCancelRequestedCaptureId(null)
      setOperationError(failureMessage(capture))
      void queryClient.invalidateQueries({ queryKey: queryKeys.failedCaptures })
    }
    if (capture?.status === 'completed' && capture.captureId === activeCaptureId) {
      rememberCapture(null)
      setCancelRequestedCaptureId(null)
      if (capture.meetingId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
        onMeetingCompleted(capture.meetingId)
      }
    }
  }, [activeCaptureId, capture, onMeetingCompleted, queryClient])

  useEffect(() => {
    if (captureQuery.error instanceof ApiError && captureQuery.error.code === 'NOT_FOUND' && activeCaptureId) {
      const cancelWasRequested = cancelRequestedCaptureId === activeCaptureId
        || (captureQuery.data?.captureId === activeCaptureId && captureQuery.data.cancelRequested === true)
      rememberCapture(null)
      setCancelRequestedCaptureId(null)
      if (cancelWasRequested) {
        setOperationError(null)
        onNotify('Grabación cancelada.')
      } else {
        setOperationError('La captura ya no está disponible. Inicia una nueva.')
      }
    }
  }, [activeCaptureId, cancelRequestedCaptureId, captureQuery.data, captureQuery.error, onNotify])

  useEffect(() => {
    if (capture && capture.status !== 'stopping' && capture.status !== 'capturing' && cancelRequestedCaptureId === capture.captureId) {
      setCancelRequestedCaptureId(null)
    }
  }, [cancelRequestedCaptureId, capture])

  async function beginCapture() {
    setOperationError(null)
    setCancelRequestedCaptureId(null)
    if (capture?.status === 'failed' || capture?.status === 'completed') rememberCapture(null)
    try {
      const started = await startMutation.mutateAsync()
      if (started.status === 'failed') {
        setOperationError(failureMessage(started))
        rememberCapture(null)
        return
      }
      rememberCapture(started.captureId)
      queryClient.setQueryData(queryKeys.capture(started.captureId), started)
    } catch (error) {
      setOperationError(describeApiError(error))
    }
  }

  async function finishCapture() {
    if (!capture || capture.status !== 'capturing') return
    setOperationError(null)
    try {
      const ready = await stopMutation.mutateAsync(capture.captureId)
      queryClient.setQueryData(queryKeys.capture(ready.captureId), ready)
      await submitProcessing(ready.captureId)
    } catch (error) {
      setOperationError(describeApiError(error))
      await captureQuery.refetch()
    }
  }

  async function discardCapture() {
    if (!capture) return
    const isNewCancellation = capture.status === 'capturing'
    const canRetryCancellation = capture.status === 'stopping'
      && (capture.cancelRequested === true || cancelRequestedCaptureId === capture.captureId)
    if (!isNewCancellation && !canRetryCancellation) return
    setOperationError(null)
    setCancelRequestedCaptureId(capture.captureId)
    try {
      const accepted = await cancelMutation.mutateAsync(capture.captureId)
      queryClient.setQueryData(queryKeys.capture(capture.captureId), accepted)
    } catch (error) {
      setOperationError(describeApiError(error))
      await Promise.all([captureQuery.refetch(), queryClient.invalidateQueries({ queryKey: queryKeys.failedCaptures })])
    }
  }

  async function submitProcessing(captureId: string) {
    setOperationError(null)
    try {
      const input = {
        captureId,
        outputLanguage: language,
        ...(title.trim() ? { title: title.trim() } : {}),
      }
      const result = await processMutation.mutateAsync(input)
      if ('id' in result) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
        rememberCapture(null)
        onMeetingCompleted(result.id, result)
        return
      }
      rememberCapture(captureId)
      queryClient.setQueryData<CaptureState>(queryKeys.capture(captureId), (previous) => previous ? { ...previous, status: result.status } : previous)
      await queryClient.invalidateQueries({ queryKey: queryKeys.failedCaptures })
    } catch (error) {
      setOperationError(describeApiError(error))
      await queryClient.invalidateQueries({ queryKey: queryKeys.failedCaptures })
    }
  }

  async function processReadyCapture() {
    if (!capture || capture.status !== 'ready') return
    await submitProcessing(capture.captureId)
  }

  return (
    <div>
      <CapturePanel
        capture={capture}
        title={title}
        language={language}
        operationError={operationError ?? (captureQuery.error ? describeApiError(captureQuery.error) : null)}
        isStarting={startMutation.isPending || (activeCaptureId !== null && captureQuery.isPending)}
        isStopping={stopMutation.isPending}
        isCancelling={cancelMutation.isPending}
        isCancelRequested={capture?.cancelRequested === true || cancelRequestedCaptureId === capture?.captureId}
        isProcessing={processMutation.isPending}
        onTitleChange={setTitle}
        onLanguageChange={setLanguage}
        onStart={() => void beginCapture()}
        onStop={() => void finishCapture()}
        onCancel={() => void discardCapture()}
        onProcess={() => void processReadyCapture()}
      />
      <FailedCapturesPanel
        onRetry={(captureId) => void submitProcessing(captureId)}
        canRetry={!captureIsBusy && !processMutation.isPending}
        retryPending={processMutation.isPending}
        onNotify={onNotify}
      />
    </div>
  )
}
