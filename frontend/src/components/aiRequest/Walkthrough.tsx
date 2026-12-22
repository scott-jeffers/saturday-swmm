/** The AI model request, step by step: what to do on this page, in the AI tool, and back on the map. */
import { useState, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { KIT_URL } from '../../lib/aiRequest/request'

type Tool = 'claude' | 'codex' | 'chat'
const TOOLS: { id: Tool; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'chat', label: 'A chat (ChatGPT, Claude, Gemini…)' },
]

const code = (t: string) => <code className="rounded bg-fg/[0.06] px-1 py-0.5 text-[12px]">{t}</code>

const OPEN: Record<Tool, ReactNode[]> = {
  claude: [
    <>Unzip the starter folder somewhere easy to find, such as Documents.</>,
    <>In the Claude desktop app, start a Claude Code session and choose that folder. Or open a terminal in the folder and type {code('claude')}.</>,
    <>Paste the request and press Enter.</>,
    <>It asks before it downloads data or runs a script. Read what it wants to do, then allow it.</>,
  ],
  codex: [
    <>Unzip the starter folder somewhere easy to find, such as Documents.</>,
    <>Open that folder in the Codex app, or open a terminal in the folder and type {code('codex')}.</>,
    <>Paste the request and press Enter.</>,
    <>To find city data online, it needs internet access. If it says it can’t reach a site, allow that site or turn on network access for the task.</>,
  ],
  chat: [
    <>Start a new chat and attach the starter .zip as it is. You don’t need to unzip it.</>,
    <>Paste the request and send it. The chat must be able to run code and make files. If yours can’t, use Claude Code or Codex instead.</>,
    <>Most chats can’t reach city or county GIS servers from their code. If it asks for a file, download it yourself and attach it.</>,
    <>Large areas are slow in a chat. Keep the first one small, such as a few blocks.</>,
  ],
}

function Step({ n, title, where, children }: { n: number; title: string; where: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 border-t border-border py-4 first:border-t-0 first:pt-0">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-fill text-[13px] font-semibold text-white" aria-hidden>
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="m-0 flex flex-wrap items-baseline gap-x-2 text-[14px] font-semibold text-fg">
          {title} <span className="text-[11.5px] font-normal text-muted">{where}</span>
        </h3>
        <div className="mt-1.5 text-[13px] leading-relaxed text-fg-soft [&_li]:mt-1 [&_ol]:m-0 [&_ol]:list-[lower-alpha] [&_ol]:pl-5 [&_li]:marker:text-muted [&_p]:m-0">{children}</div>
      </div>
    </li>
  )
}

export function Walkthrough({ onStart }: { onStart: () => void }) {
  const [tool, setTool] = useState<Tool>('claude')
  return (
    <section className="max-w-3xl rounded-[var(--radius-panel)] border border-border bg-elevated p-5" aria-label="Step by step">
      <ol className="m-0 list-none p-0">
        <Step n={1} title="Fill in the request" where="This page">
          <ol>
            <li>Find the place, then draw a box around the area. Start small: a neighborhood or a few hundred acres.</li>
            <li>Choose 1D pipes, a 2D surface, or both.</li>
            <li>
              For each layer choose <b>Find online</b>, <b>My file</b> or <b>Skip</b>. If you have the city’s pipe file, use it: it beats anything online.
            </li>
            <li>Check the design storm depths. They come from NOAA Atlas 14 at the red pin.</li>
            <li>Write anything the AI couldn’t know in the comments, such as a pipe that was replaced.</li>
          </ol>
          <p className="!mt-2">
            <button type="button" className="text-accent hover:underline" onClick={onStart}>
              Go to the request
            </button>
          </p>
        </Step>
        <Step n={2} title="Get the starter folder and copy the request" where="This page">
          <ol>
            <li>
              Press <b>Download starter folder</b>. Saturday-SWMM downloads the terrain, land cover, soils and streets it can, and packs them with your files and instructions for the AI.
            </li>
            <li>
              Press <b>Copy request</b>.
            </li>
          </ol>
        </Step>
        <Step n={3} title="Give it to your AI" where="Your AI tool">
          <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Which AI tool">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tool === t.id}
                onClick={() => setTool(t.id)}
                className={cn('h-7 rounded-full border px-3 text-[12px]', tool === t.id ? 'border-accent bg-accent/10 font-medium text-accent-soft' : 'border-border text-fg-soft hover:text-fg')}
              >
                {t.label}
              </button>
            ))}
          </div>
          <ol>
            {OPEN[tool].map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ol>
        </Step>
        <Step n={4} title="Check the layers before the model is built" where="The map">
          <ol>
            <li>The AI stops after collecting the layers and gives you a .zip.</li>
            <li>Drop the .zip on the Saturday-SWMM start page. The map opens with every layer, and a list beside it says what was found, estimated or missing.</li>
            <li>Turn layers on and off, and click a pipe or a culvert to see where its data came from.</li>
            <li>
              Mark each layer <b>Looks right</b> or <b>Needs a fix</b>, and answer the AI’s questions.
            </li>
            <li>
              Press <b>Copy review</b> and paste it into the same AI conversation.
            </li>
          </ol>
        </Step>
        <Step n={5} title="Check the model" where="The map">
          <ol>
            <li>When the layers are right, the AI builds the model and gives you a second .zip. Drop it on the start page the same way.</li>
            <li>Start with the assumptions in the list: they matter most.</li>
            <li>Open Model check to catch missing sizes, pipes that run uphill and nodes that go nowhere.</li>
          </ol>
        </Step>
        <Step n={6} title="Run it" where="The map">
          <ol>
            <li>Press Run. 1D models run right in your browser.</li>
            <li>A 2D model runs on your own computer, through the Saturday-SWMM Runner, or in your NEER account. Use the arrow beside Run to choose.</li>
            <li>If the AI left the 2D mesh to you, make it first under Settings → 2D meshing.</li>
          </ol>
        </Step>
      </ol>
      <p className="m-0 border-t border-border pt-4 text-[12px] leading-relaxed text-muted">
        Saturday-SWMM doesn’t run an AI and never receives your files. Your AI tool does see what you give it, under your own account and its terms. The result is a starting model for an engineer to check, not a finished design.{' '}
        <a href={KIT_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
          See the instructions the AI follows
        </a>
      </p>
    </section>
  )
}
