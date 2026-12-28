/**
 * What Saturday-SWMM Online sends, and to whom. The start page has the short version and the
 * About page the full one. The HydroCouple Registry lists the app on the condition that the
 * page says this, so keep both true when a feature starts talking to a new service.
 */
import { Link } from 'react-router-dom'

/** Whose software this is, so nobody takes it for an official SWMM. */
export const INDEPENDENCE =
  'Saturday-SWMM is an independent project by Scott Jeffers. It is not affiliated with or endorsed by the U.S. EPA, the PySWMM developers, HydroCouple or the OpenSWMM project.'

export function DataUseShort() {
  return (
    <>
      Your files stay in this browser. Saturday-SWMM has no server, so they are never sent to us. A model leaves your
      computer only if you run it in NEER, save it to GitHub or share it in a link.{' '}
      <Link to="/about#your-data" className="text-accent-soft underline underline-offset-2">
        What is sent where
      </Link>
    </>
  )
}

export function DataUseText() {
  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed text-fg-soft">
      <p className="m-0">
        Saturday-SWMM has no server, no accounts and no tracking. The files you open are read in this browser and kept in its
        storage until you close them on the start page. Runs in this browser, or with the Runner on your own computer, send
        your model nowhere else.
      </p>
      <div>
        <p className="m-0">Your model leaves your computer only when you choose one of these:</p>
        <ul className="m-0 mt-1 list-disc space-y-1 pl-5">
          <li>Run in NEER uploads the model to your own NEER account.</li>
          <li>Save to GitHub sends the project to the GitHub repository you pick.</li>
          <li>
            A share link can carry your edits, or a whole EPANET model, inside the link itself. Anyone who has the link can
            read them.
          </li>
        </ul>
      </div>
      <p className="m-0">
        Maps, place search, rainfall, elevation, soils, land cover, streams, gauges and streets come from public services such
        as OpenStreetMap, Esri, USGS, NOAA and USDA. They receive the place you search for, or the point or area you are
        looking at, but not your model. A web layer you add yourself works the same way. Like any website, those services and
        our web host can see your internet address. Music plays only if you turn it on, straight from the radio station you pick.
      </p>
    </div>
  )
}
