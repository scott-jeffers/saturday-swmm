import { Link, useSearchParams } from 'react-router-dom'
import { CalibrationPanel } from '../components/results/CalibrationPanel'
import { StatisticsPanel } from '../components/results/StatisticsPanel'
import { SensitivityRuns } from '../components/results/SensitivityRuns'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChartColumnIncreasing, ChartScatter, Download, FileText, GitCompareArrows, ListChecks, Play, Printer, Table2, Target } from 'lucide-react'
import type { ReactNode } from 'react'
import { ReportDocument } from './ReportPage'
import { CompareRuns } from '../components/results/CompareRuns'
import { exportNetworkGeoJson } from '../lib/exportFiles'
import { ReportTables } from '../components/ReportTables'
import { RunSummaryBody, useRunSummary } from '../components/RunSummaryCard'
import { ProblemsList } from '../components/results/ProblemsList'
import { ProblemsTab } from '../components/results/ProblemsTab'
import { RunStory } from '../components/results/RunStory'
import { StatusDetails } from '../components/results/StatusDetails'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'
import { api } from '../api/client'
import { useRunStatus } from '../hooks/useRunStatus'
import { cn } from '../lib/cn'
import { Button, PageHeader, Panel, Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui'

type ResultsTab = 'summary' | 'problems' | 'tables' | 'statistics' | 'compare' | 'calibration' | 'report'
// Graphs are their own tab in the top bar.
const TABS: ResultsTab[] = ['summary', 'problems', 'tables', 'statistics', 'compare', 'calibration', 'report']

/** The dashed "nothing here yet" box, with the next step. */
function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
      <ChartColumnIncreasing className="mx-auto h-6 w-6 text-ic-report" aria-hidden />
      <p className="m-0 mt-2 text-[13px] text-fg-soft">{children}</p>
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  )
}

const runButton = (
  <Button size="sm" variant="primary" onClick={() => window.dispatchEvent(new Event('saturday-swmm-run'))}>
    <Play className="h-3.5 w-3.5" /> Run the model
  </Button>
)

export function ResultsPage() {
  // The tab is in the address (results?tab=report), so other pages can link to one.
  // "rpt" (the report file) now lives in the Report tab.
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab = (asked === 'rpt' ? 'report' : TABS.includes(asked as ResultsTab) ? asked : 'summary') as ResultsTab
  const setTab = (t: ResultsTab) => setParams((p) => (p.set('tab', t), p.delete('view'), p), { replace: true })
  const reportView = asked === 'rpt' || params.get('view') === 'file' ? 'file' : 'document'
  const setReportView = (v: 'file' | 'document') =>
    setParams((p) => (p.set('tab', 'report'), v === 'file' ? p.set('view', 'file') : p.delete('view'), p), { replace: true })
  const { data: runStatus } = useRunStatus()

  const project = useQuery({
    queryKey: ['project'],
    queryFn: api.currentProject,
    retry: false,
  })

  const rpt = useQuery({
    queryKey: ['rpt', project.data?.inp_path, project.data?.has_rpt, runStatus?.status],
    queryFn: api.getRpt,
    enabled: Boolean(project.data) && tab === 'report' && reportView === 'file',
    retry: false,
  })

  const summary = useRunSummary([project.data?.inp_path, project.data?.has_rpt, runStatus?.status, runStatus?.engine])
  const s = summary.data?.available ? summary.data : null

  if (project.isError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Panel className="max-w-md">
          <h1 className="m-0 text-xl font-semibold">Results</h1>
          <p className="mt-2 text-sm text-danger">Open a project first.</p>
          <Link className="mt-3 inline-block text-sm text-accent-soft" to="/">
            Back to open
          </Link>
        </Panel>
      </div>
    )
  }

  const noResults = summary.isLoading ? (
    <p className="text-[13px] text-muted">Loading…</p>
  ) : summary.isError ? (
    <p className="text-[13px] text-danger">Couldn’t read the report: {(summary.error as Error).message}</p>
  ) : (
    <Empty action={runButton}>No results yet for this model and storm.</Empty>
  )

  return (
    <div className="h-full overflow-auto print:overflow-visible">
      <div className="mx-auto max-w-[96rem] px-6 py-5 print:max-w-none print:p-0">
        <PageHeader
          className="print-hidden"
          title="Results"
          description={
            <>
              {project.data?.inp_name}
              {project.data?.scenario_name && project.data.scenario_name !== 'Base' ? ` · ${project.data.scenario_name}` : ''}
              {project.data?.storm_name ? ` · ${project.data.storm_name}` : ''}
            </>
          }
          actions={
            <>
              {tab === 'report' && reportView === 'document' && s && (
                <Button size="md" variant="primary" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5" /> Print or save as PDF
                </Button>
              )}
              <ManualLink href={MANUAL.results}>In the manual</ManualLink>
            </>
          }
        />

        <Tabs value={tab} onValueChange={(v) => setTab(v as ResultsTab)}>
          <TabsList className="print-hidden">
            <TabsTrigger value="summary">
              <ListChecks className="h-3.5 w-3.5" />
              Summary
            </TabsTrigger>
            <TabsTrigger value="problems">
              <AlertTriangle className="h-3.5 w-3.5" />
              Problems
            </TabsTrigger>
            <TabsTrigger value="tables">
              <Table2 className="h-3.5 w-3.5" />
              Tables
            </TabsTrigger>
            <TabsTrigger value="statistics">
              <ChartScatter className="h-3.5 w-3.5" />
              Statistics
            </TabsTrigger>
            <TabsTrigger value="compare">
              <GitCompareArrows className="h-3.5 w-3.5" />
              Compare runs
            </TabsTrigger>
            <TabsTrigger value="calibration">
              <Target className="h-3.5 w-3.5" />
              Calibration and sensitivity
            </TabsTrigger>
            <TabsTrigger value="report">
              <FileText className="h-3.5 w-3.5" />
              Report
            </TabsTrigger>
          </TabsList>

          <TabsContent value="summary" className="mt-4 pb-6">
            {s ? (
              <div className="space-y-4">
                <Panel
                  title="Run summary"
                  actions={
                    project.data && (
                      <Button size="sm" variant="ghost" title="Network as GeoJSON (WGS84) with peak depth, flow and runoff" onClick={() => void exportNetworkGeoJson(project.data!)}>
                        <Download className="h-3.5 w-3.5" /> GeoJSON
                      </Button>
                    )
                  }
                >
                  <RunSummaryBody s={s} wide />
                  <StatusDetails s={s} />
                </Panel>
                <Panel title="What happened when">
                  <RunStory summary={s} />
                </Panel>
                <Panel
                  title="Problems, worst first"
                  actions={
                    <Button size="sm" variant="ghost" onClick={() => setTab('problems')}>
                      All checks and limits
                    </Button>
                  }
                >
                  <ProblemsList summary={s} />
                </Panel>
              </div>
            ) : (
              noResults
            )}
          </TabsContent>

          <TabsContent value="problems" className="mt-4 pb-6">
            {s ? <ProblemsTab summary={s} /> : noResults}
          </TabsContent>

          <TabsContent value="tables" className="mt-4 pb-6">
            {s ? <ReportTables tables={s.tables ?? []} /> : noResults}
          </TabsContent>

          <TabsContent value="statistics" className="mt-4 pb-6">
            {s ? <StatisticsPanel /> : noResults}
          </TabsContent>

          <TabsContent value="compare" className="mt-4">
            <CompareRuns />
          </TabsContent>

          <TabsContent value="calibration" className="mt-4 pb-6">
            <div className="space-y-4">
              <CalibrationPanel />
              <SensitivityRuns />
            </div>
          </TabsContent>

          <TabsContent value="report" className="mt-4 pb-6 print:mt-0">
            <div className="print-hidden mb-3 inline-flex gap-0.5 rounded-md border border-border p-0.5" role="radiogroup" aria-label="Report view">
              {(
                [
                  ['document', 'Printable report'],
                  ['file', 'Report file (.rpt)'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={reportView === v}
                  onClick={() => setReportView(v)}
                  className={cn('h-7 rounded px-2.5 text-[12px]', reportView === v ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:bg-fg/5 hover:text-fg')}
                >
                  {label}
                </button>
              ))}
            </div>
            {reportView === 'document' ? (
              <ReportDocument embedded />
            ) : rpt.isLoading ? (
              <p className="text-[13px] text-muted">Loading…</p>
            ) : rpt.data ? (
              <pre className="m-0 max-h-[72vh] min-h-[320px] overflow-auto rounded-[var(--radius-panel)] border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-fg-soft">
                {rpt.data.text}
              </pre>
            ) : project.data?.has_rpt && rpt.isError ? (
              <p className="text-[13px] text-danger">{(rpt.error as Error).message}</p>
            ) : (
              <Empty action={runButton}>No report file yet. Running the model writes one.</Empty>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
