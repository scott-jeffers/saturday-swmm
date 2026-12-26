import { setPref } from './lib/prefs'
import { setScenariosOpen } from './lib/scenariosPanel'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ProjectPage } from './pages/ProjectPage'
import { ViewerHomePage } from './pages/ViewerHomePage'
import { IS_VIEWER } from './lib/mode'
import { NewModelDialog } from './components/NewModelDialog'
import { MapPage } from './pages/MapPage'
import { ShareLinkOpener } from './components/ShareLinkOpener'
import { LockedModelOpener } from './components/LockedModelOpener'
import { FirstOpenNotice } from './components/FirstOpenNotice'
import { EPANET_PATH, missionIn } from './epanet/entry'

// Secondary pages load on first visit so the app starts faster
// (the code editor, charts and storm tools are large).
const EditorStatus = IS_VIEWER ? lazy(() => import('./viewer/py/EditorStatus')) : null
const ResultsPage = lazy(() => import('./pages/ResultsPage').then((m) => ({ default: m.ResultsPage })))
const TablePage = lazy(() => import('./pages/TablePage').then((m) => ({ default: m.TablePage })))
const StormPage = lazy(() => import('./pages/StormPage').then((m) => ({ default: m.StormPage })))
const ControlsPage = lazy(() => import('./pages/ControlsPage').then((m) => ({ default: m.ControlsPage })))
const RunsPage = lazy(() => import('./pages/RunsPage').then((m) => ({ default: m.RunsPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const ModelDataPage = lazy(() => import('./pages/ModelDataPage').then((m) => ({ default: m.ModelDataPage })))
function EditorRedirect() {
  const loc = useLocation()
  const q = new URLSearchParams(loc.search)
  q.set('view', 'text')
  return <Navigate to={`/data?${q.toString()}`} replace />
}
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })))
const AiRequestPage = lazy(() => import('./pages/AiRequestPage').then((m) => ({ default: m.AiRequestPage })))
const LidPage = lazy(() => import('./pages/LidPage').then((m) => ({ default: m.LidPage })))
const HistoryPage = lazy(() => import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })))
const SeriesPage = lazy(() => import('./pages/SeriesPage').then((m) => ({ default: m.SeriesPage })))
const WaterQualityPage = lazy(() => import('./pages/WaterQualityPage').then((m) => ({ default: m.WaterQualityPage })))
const TransectsPage = lazy(() => import('./pages/TransectsPage').then((m) => ({ default: m.TransectsPage })))
const GroundwaterPage = lazy(() => import('./pages/GroundwaterPage').then((m) => ({ default: m.GroundwaterPage })))
const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })))
const ConsolePage = lazy(() => import('./pages/ConsolePage').then((m) => ({ default: m.ConsolePage })))
const DesignPage = lazy(() => import('./pages/DesignPage').then((m) => ({ default: m.DesignPage })))
// The EPANET viewer stands alone (own page, own bundle, outside the SWMM shell): see epanet/entry.ts.
const EpanetPage = lazy(() => import('./epanet/EpanetPage'))
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })))

function PageFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <p className="m-0 text-sm text-muted">Loading…</p>
    </div>
  )
}
import { AppShell } from './components/layout/AppShell'
import { PageErrorBoundary } from './components/PageErrorBoundary'
import { ToastProvider, useToast } from './components/ui'
import { GitHubDialog } from './components/GitHubDialog'
import { api } from './api/client'
import { cn } from './lib/cn'
import {
  clearStoredProjectPath,
  readStoredProjectPath,
  writeStoredProjectPath,
} from './lib/projectSession'

function AppInner() {
  const [projectPath, setProjectPathState] = useState(readStoredProjectPath)
  const [bootstrapped, setBootstrapped] = useState(() => !readStoredProjectPath())
  const needsBootstrap = useRef(Boolean(readStoredProjectPath()))
  const location = useLocation()
  const { toast } = useToast()
  const onMap = location.pathname === '/map'
  // "New model" from anywhere (project menu, start pages, Ctrl K) opens one dialog.
  const [newModelOpen, setNewModelOpen] = useState(false)
  useEffect(() => {
    const on = () => setNewModelOpen(true)
    window.addEventListener('saturday-swmm-new-model', on)
    return () => window.removeEventListener('saturday-swmm-new-model', on)
  }, [])

  const setActiveProject = useCallback((path: string | null) => {
    const trimmed = path?.trim() || null
    if (trimmed) {
      writeStoredProjectPath(trimmed)
      setProjectPathState(trimmed)
    } else {
      clearStoredProjectPath()
      setProjectPathState(null)
    }
  }, [])

  // Rehydrate backend active project after reload / lost in-memory state
  useEffect(() => {
    if (!projectPath) {
      needsBootstrap.current = false
      setBootstrapped(true)
      return
    }

    let cancelled = false
    void api
      .openProject(projectPath)
      .then(() => {
        if (cancelled) return
        needsBootstrap.current = false
        setBootstrapped(true)
      })
      .catch((err) => {
        if (cancelled) return
        if (needsBootstrap.current) {
          needsBootstrap.current = false
          clearStoredProjectPath()
          setProjectPathState(null)
          toast({
            title: 'Project no longer available',
            description: (err as Error).message,
            tone: 'danger',
          })
        }
        setBootstrapped(true)
      })

    return () => {
      cancelled = true
    }
  }, [projectPath, toast])

  if (projectPath && !bootstrapped) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-surface text-fg">
        <p className="m-0 text-sm text-muted">Restoring project…</p>
      </div>
    )
  }

  return (
    <AppShell projectPath={projectPath}>
      <NewModelDialog open={newModelOpen} onOpenChange={setNewModelOpen} onCreated={(p) => setActiveProject(p)} />
      <GitHubDialog onOpen={(path) => setActiveProject(path)} />
      {IS_VIEWER && <ShareLinkOpener onOpen={(path) => setActiveProject(path)} />}
      {IS_VIEWER && <LockedModelOpener onOpen={(path) => setActiveProject(path)} />}
      <div className="relative h-full min-h-0">
        {/* Keep map mounted so camera / GL context survive tab switches */}
        {projectPath && (
          <div
            className={cn(
              'absolute inset-0 flex min-h-0 flex-col',
              onMap ? 'z-10' : 'print-hidden pointer-events-none invisible z-0',
            )}
            aria-hidden={!onMap}
            data-map-hidden={onMap ? undefined : ''}
          >
            <PageErrorBoundary resetKey="map">
              <MapPage projectPath={projectPath} visible={onMap} />
            </PageErrorBoundary>
          </div>
        )}

        <div
          className={cn(
            'h-full min-h-0',
            onMap ? 'pointer-events-none invisible' : 'relative z-10',
          )}
        >
          <PageErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route
              path="/"
              element={
                IS_VIEWER ? (
                  <ViewerHomePage onOpen={(path) => setActiveProject(path)} />
                ) : (
                  <ProjectPage
                    projectPath={projectPath}
                    onOpen={(path) => setActiveProject(path || null)}
                  />
                )
              }
            />
            <Route path="/editor" element={<EditorRedirect />} />
            <Route
              path="/map"
              element={projectPath ? null : <Navigate to="/" replace />}
            />
            <Route
              path="/settings"
              element={
                projectPath ? (
                  <SettingsPage projectPath={projectPath} />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route path="/controls" element={projectPath ? <ControlsPage /> : <Navigate to="/" replace />} />
            <Route
              path="/table"
              element={projectPath ? <TablePage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/storm"
              element={
                projectPath ? (
                  <StormPage projectPath={projectPath} />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route
              path="/results"
              element={projectPath ? <ResultsPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/data"
              element={projectPath ? <ModelDataPage /> : <Navigate to="/" replace />}
            />
            {IS_VIEWER && <Route path="/library" element={<LibraryPage onOpen={(path) => setActiveProject(path)} />} />}
            {IS_VIEWER && <Route path="/ai-request" element={<AiRequestPage />} />}
            <Route path="/lid" element={projectPath ? <LidPage /> : <Navigate to="/" replace />} />
            <Route path="/series" element={projectPath ? <SeriesPage /> : <Navigate to="/" replace />} />
            <Route path="/quality" element={projectPath ? <WaterQualityPage /> : <Navigate to="/" replace />} />
            <Route path="/transects" element={projectPath ? <TransectsPage /> : <Navigate to="/" replace />} />
            <Route path="/groundwater" element={projectPath ? <GroundwaterPage /> : <Navigate to="/" replace />} />
            <Route path="/history" element={projectPath ? <HistoryPage /> : <Navigate to="/" replace />} />
            <Route path="/overview" element={projectPath ? <OverviewPage /> : <Navigate to="/" replace />} />
            <Route path="/scenarios" element={projectPath ? <OpenScenarios /> : <Navigate to="/" replace />} />
            <Route path="/runs" element={projectPath ? <RunsPage /> : <Navigate to="/" replace />} />
            <Route path="/report" element={projectPath ? <Navigate to="/results?tab=report" replace /> : <Navigate to="/" replace />} />
            <Route path="/console" element={projectPath ? <ConsolePage /> : <Navigate to="/" replace />} />
            <Route path="/design" element={<DesignPage />} />
            <Route path="/site-data" element={projectPath ? <OpenGisPanel tab="site" /> : <Navigate to="/" replace />} />
            <Route path="/about" element={<AboutPage />} />
            {/* An address that isn't a page (an old link, a typo) goes somewhere useful, never a blank page. */}
            <Route path="*" element={<Navigate to={projectPath ? '/overview' : '/'} replace />} />
          </Routes>
          </Suspense>
          </PageErrorBoundary>
        </div>
      </div>
    </AppShell>
  )
}

/** EPANET has its own full-screen page; everything else is the SWMM app. */
function AppRoot() {
  const { pathname } = useLocation()
  if (pathname === EPANET_PATH || pathname.startsWith(`${EPANET_PATH}/`)) {
    return (
      <PageErrorBoundary resetKey="epanet">
        <Suspense fallback={<PageFallback />}>
          <EpanetPage />
        </Suspense>
      </PageErrorBoundary>
    )
  }
  return <AppInner />
}

/** The license notice, except over the kids' game, which has its own line at the end; it shows on leaving the game. */
function Notice() {
  const { pathname, search } = useLocation()
  return pathname === EPANET_PATH && missionIn(search) ? null : <FirstOpenNotice />
}

export default function App() {
  return (
    <ToastProvider>
      <AppRoot />
      <Notice />
      {EditorStatus && (
        <Suspense fallback={null}>
          <EditorStatus />
        </Suspense>
      )}
    </ToastProvider>
  )
}

/** Old links to the Scenarios page: the panel now holds the list, beside every page. */
function OpenScenarios() {
  useEffect(() => setScenariosOpen(true), [])
  return <Navigate to="/runs" replace />
}

/** Old Site data address: the map with its GIS panel open. */
function OpenGisPanel({ tab }: { tab: 'layers' | 'site' }) {
  setPref('gis-panel', '1')
  setPref('gis-panel-tab', tab)
  return <Navigate to="/map" replace />
}
