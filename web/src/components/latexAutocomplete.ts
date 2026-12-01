import { snippetCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';

export interface LatexSlashCommand {
  id: string;
  label: string;
  desc: string;
  template: string;
}

export const LATEX_SNIPPETS: LatexSlashCommand[] = [
  { id: 'sec', label: '\\section', desc: 'Section heading', template: '\\section{${1:Title}}\n${0}' },
  { id: 'subsec', label: '\\subsection', desc: 'Subsection heading', template: '\\subsection{${1:Title}}\n${0}' },
  { id: 'eq', label: '\\begin{equation}', desc: 'Numbered equation', template: '\\begin{equation}\n  ${1:E = mc^2}\n  \\label{eq:${2:name}}\n\\end{equation}\n${0}' },
  { id: 'align', label: '\\begin{align}', desc: 'Aligned equations', template: '\\begin{align}\n  ${1:a} &= ${2:b} \\\\\n  ${3:c} &= ${4:d}\n\\end{align}\n${0}' },
  { id: 'fig', label: '\\begin{figure}', desc: 'Figure with caption', template: '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{figures/${1:image.png}}\n  \\caption{${2:Caption}}\n  \\label{fig:${3:label}}\n\\end{figure}\n${0}' },
  { id: 'tab', label: '\\begin{table}', desc: 'Booktabs table', template: '\\begin{table}[htbp]\n  \\centering\n  \\caption{${1:Caption}}\n  \\label{tab:${2:label}}\n  \\begin{tabular}{${3:lcc}}\n    \\toprule\n    ${4:Col 1} & ${5:Col 2} & ${6:Col 3} \\\\\n    \\midrule\n    ${7:Val} & ${8:Val} & ${9:Val} \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}\n${0}' },
  { id: 'item', label: '\\begin{itemize}', desc: 'Bulleted list', template: '\\begin{itemize}\n  \\item ${1:Item}\n\\end{itemize}\n${0}' },
  { id: 'enum', label: '\\begin{enumerate}', desc: 'Numbered list', template: '\\begin{enumerate}\n  \\item ${1:Item}\n\\end{enumerate}\n${0}' },
  { id: 'cite', label: '\\cite', desc: 'Bibliography citation', template: '\\cite{${1:key}}' },
  { id: 'ref', label: '\\ref', desc: 'Cross-reference', template: '\\ref{${1:label}}' },
  { id: 'frac', label: '\\frac', desc: 'Fraction', template: '\\frac{${1:num}}{${2:den}}' },
  { id: 'sum', label: '\\sum', desc: 'Summation', template: '\\sum_{${1:i=1}}^{${2:n}} ${0}' },
  { id: 'int', label: '\\int', desc: 'Integral', template: '\\int_{${1:a}}^{${2:b}} ${0}\\,dx' },
];

const CM_OPTIONS: Completion[] = LATEX_SNIPPETS.map((s) =>
  snippetCompletion(s.template, {
    label: s.label,
    detail: s.desc,
    type: 'keyword',
  }),
);

export function latexCompletions(context: CompletionContext) {
  const word = context.matchBefore(/\\[a-zA-Z]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return {
    from: word.from,
    options: CM_OPTIONS,
  };
}
