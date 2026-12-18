// The made-up paper the README screenshots show. No people: the references are by organisations.
import { rough, wordy } from './script.mjs'

export const paper: Record<string, string> = {
  'main.tex': String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath}
\usepackage{booktabs}
\usepackage[hidelinks]{hyperref}

\title{Tidal Forcing of Coastal Upwelling:\\ A Ten-Year Record from the Galician Shelf}
\author{}
\date{}

\begin{document}
\maketitle

\begin{abstract}
Coastal upwelling off Galicia supports one of the most productive fisheries in Europe.
${wordy}
Spring tides weaken the cross-shelf transport by up to 18\%, which delays the onset of upwelling events by one to three days.
\end{abstract}

\section{Introduction}
Wind-driven upwelling brings cold, nutrient-rich water to the surface along eastern boundary currents~\cite{gosr2020}.
On the Galician shelf, northerly winds between April and October drive an offshore Ekman transport
\begin{equation}
  M_x = \frac{\tau_y}{\rho_0 f},
  \label{eq:ekman}
\end{equation}
where $\tau_y$ is the alongshore wind stress, $\rho_0$ a reference density and $f$ the Coriolis parameter.
${rough}

\input{sections/data}
\input{sections/results}

\bibliographystyle{unsrt}
\bibliography{references}
\end{document}
`,
  'sections/data.tex': String.raw`\section{Data}
We use hourly records from three moorings (Table~\ref{tab:moorings}) deployed between 2014 and 2024,
together with ERA5 winds~\cite{era5} and the regional ocean reanalysis~\cite{ibi}.

\begin{table}[h]
  \centering
  \begin{tabular}{lccc}
    \toprule
    Mooring & Depth (m) & Distance (km) & Record (days) \\
    \midrule
    Silleiro   & 85  & 12 & 3\,410 \\
    C\'ies     & 60  & 6  & 3\,265 \\
    Finisterre & 120 & 21 & 2\,980 \\
    \bottomrule
  \end{tabular}
  \caption{Moorings used in this study.}
  \label{tab:moorings}
\end{table}

Seawater properties follow TEOS-10~\cite{teos10}.
`,
  'sections/results.tex': String.raw`\section{Results}
Upwelling indices computed from the moorings agree with the wind-based index of
Eq.~\eqref{eq:ekman} ($r = 0.81$), but the residuals show a clear fortnightly cycle,
in phase with the spring--neap tides.

\subsection{Tidal modulation}
During spring tides, bottom friction on the shelf grows and the cross-shelf transport
falls by 12--18\,\%. The upwelling front then reaches the inner shelf one to three days later
than the wind alone predicts.
`,
  'references.bib': String.raw`@book{gosr2020,
  author    = {{IOC-UNESCO}},
  title     = {Global Ocean Science Report 2020},
  publisher = {UNESCO Publishing},
  year      = {2020}
}

@misc{era5,
  author = {{Copernicus Climate Change Service}},
  title  = {{ERA5} hourly data on single levels from 1940 to present},
  year   = {2023}
}

@misc{ibi,
  author = {{Copernicus Marine Service}},
  title  = {Atlantic--Iberian Biscay Irish Ocean Physics Reanalysis},
  year   = {2024}
}

@techreport{teos10,
  author      = {{IOC, SCOR and IAPSO}},
  title       = {The international thermodynamic equation of seawater -- 2010},
  institution = {UNESCO},
  number      = {56},
  year        = {2010}
}
`,
}

// The other projects in the list: name and built-in template.
export const others: { name: string; template: string }[] = [
  { name: 'PhD thesis: ocean mixing on continental shelves', template: 'thesis' },
  { name: 'EGU poster: tidal mixing fronts', template: 'article' },
  { name: 'Lecture slides: geophysical fluid dynamics', template: 'beamer' },
  { name: 'Grant proposal 2027', template: 'article' },
]

// The one account, shown in the account menu.
export const account = 'refract@userefract.dev'
