import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getApiHealth } from '../features/capture/api'
import { CaptureWorkspace } from '../features/capture/CaptureWorkspace'
import { useFailedCaptures } from '../features/capture/useFailedCaptures'
import { DiagnosticsPanel } from '../features/diagnostics/DiagnosticsPanel'
import { getMeeting } from '../features/meetings/api'
import { MeetingHistoryPanel } from '../features/meetings/MeetingHistoryPanel'
import { describeApiError } from '../shared/api/client'
import { queryKeys } from '../shared/api/queryKeys'
import type { MeetingDetails } from '../shared/api/schemas'
import { Toast } from '../shared/ui/Toast'

interface ToastState {
  message: string
  kind: 'success' | 'error'
  key: number
}

type AppTab = 'capture' | 'history' | 'diagnostics'

export function MeetingNotesApp() {
  const queryClient = useQueryClient()
  const [toast, setToast] = useState<ToastState | null>(null)
  const [activeTab, setActiveTab] = useState<AppTab>('capture')
  const activeTabRef = useRef<AppTab>('capture')
  const captureTabRef = useRef<HTMLButtonElement>(null)
  const historyTabRef = useRef<HTMLButtonElement>(null)
  const diagnosticsTabRef = useRef<HTMLButtonElement>(null)
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: getApiHealth,
    retry: false,
    refetchInterval: 5000,
  })
  const failedCapturesQuery = useFailedCaptures()
  const hasFailedCaptures = failedCapturesQuery.data?.pages.some((page) => page.items.length > 0) ?? false

  const notify = useCallback((message: string, kind: ToastState['kind'] = 'error') => {
    setToast({ message, kind, key: Date.now() })
  }, [])

  const selectTab = useCallback((tab: AppTab) => {
    activeTabRef.current = tab
    setActiveTab(tab)
  }, [])

  const showCompletedMeeting = useCallback((meetingId: string, meeting?: MeetingDetails) => {
    if (activeTabRef.current !== 'history') {
      selectTab('history')
      historyTabRef.current?.focus()
    }
    notify('Las notas están listas. Ya puedes revisarlas en Historial.', 'success')

    if (meeting) {
      queryClient.setQueryData(queryKeys.meeting(meetingId), meeting)
      return
    }

    void queryClient.fetchQuery({
      queryKey: queryKeys.meeting(meetingId),
      queryFn: () => getMeeting(meetingId),
    }).catch((error: unknown) => notify(describeApiError(error)))
  }, [notify, queryClient, selectTab])

  function selectAdjacentTab(event: KeyboardEvent<HTMLButtonElement>) {
    let nextTab: AppTab | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const tabs: AppTab[] = ['capture', 'history', 'diagnostics']
      const currentIndex = tabs.indexOf(activeTab)
      const offset = event.key === 'ArrowRight' ? 1 : -1
      nextTab = tabs[(currentIndex + offset + tabs.length) % tabs.length]
    } else if (event.key === 'Home') {
      nextTab = 'capture'
    } else if (event.key === 'End') {
      nextTab = 'diagnostics'
    }

    if (!nextTab) return
    event.preventDefault()
    selectTab(nextTab)
    if (nextTab === 'capture') captureTabRef.current?.focus()
    else if (nextTab === 'history') historyTabRef.current?.focus()
    else diagnosticsTabRef.current?.focus()
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex items-center sm:mb-8">
        <h1 className="m-0 text-ink">MeetingNotes</h1>
      </header>

      {healthQuery.isError ? (
        <div className="mb-6 border-l-2 border-l-negative border-y border-r border-line bg-surface-muted px-4 py-4 text-sm leading-6 text-ink" role="alert">
          No se pudo conectar con la API local. Inicia el backend para usar la aplicación.
        </div>
      ) : null}

      <div className="border-b border-line" role="tablist" aria-label="Secciones principales">
        <div className="flex gap-2">
          <button
            ref={captureTabRef}
            id="capture-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === 'capture'}
            aria-controls="capture-panel"
            aria-label={hasFailedCaptures ? 'Capturar. Hay capturas fallidas pendientes.' : 'Capturar'}
            tabIndex={activeTab === 'capture' ? 0 : -1}
            onClick={() => selectTab('capture')}
            onKeyDown={selectAdjacentTab}
            className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-base font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus ${activeTab === 'capture' ? 'border-focus text-ink' : 'border-transparent text-muted hover:text-ink'}`}
          >
            Capturar
            {hasFailedCaptures ? <span className="h-2 w-2 rounded-full border border-ink bg-warning" aria-hidden="true" /> : null}
          </button>
          <button
            ref={historyTabRef}
            id="history-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            aria-controls="history-panel"
            tabIndex={activeTab === 'history' ? 0 : -1}
            onClick={() => selectTab('history')}
            onKeyDown={selectAdjacentTab}
            className={`inline-flex min-h-11 items-center border-b-2 px-4 text-base font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus ${activeTab === 'history' ? 'border-focus text-ink' : 'border-transparent text-muted hover:text-ink'}`}
          >
            Historial
          </button>
          <button
            ref={diagnosticsTabRef}
            id="diagnostics-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === 'diagnostics'}
            aria-controls="diagnostics-panel"
            tabIndex={activeTab === 'diagnostics' ? 0 : -1}
            onClick={() => selectTab('diagnostics')}
            onKeyDown={selectAdjacentTab}
            className={`inline-flex min-h-11 items-center border-b-2 px-4 text-base font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus ${activeTab === 'diagnostics' ? 'border-focus text-ink' : 'border-transparent text-muted hover:text-ink'}`}
          >
            Diagnóstico
          </button>
        </div>
      </div>

      <div
        id="capture-panel"
        role="tabpanel"
        aria-labelledby="capture-tab"
        tabIndex={0}
        hidden={activeTab !== 'capture'}
        className="mt-6 max-w-4xl focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <CaptureWorkspace onNotify={notify} onMeetingCompleted={showCompletedMeeting} />
      </div>
      <div
        id="history-panel"
        role="tabpanel"
        aria-labelledby="history-tab"
        tabIndex={0}
        hidden={activeTab !== 'history'}
        className="mt-6 max-w-4xl focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <MeetingHistoryPanel onNotify={notify} />
      </div>
      <div
        id="diagnostics-panel"
        role="tabpanel"
        aria-labelledby="diagnostics-tab"
        tabIndex={0}
        hidden={activeTab !== 'diagnostics'}
        className="focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <DiagnosticsPanel active={activeTab === 'diagnostics'} />
      </div>

      <Toast message={toast?.message ?? null} kind={toast?.kind} key={toast?.key} />
    </main>
  )
}
