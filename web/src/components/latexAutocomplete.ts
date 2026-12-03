import { snippetCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';

const SNIPPETS: Array<[string, string, string]> = [
  ['\\section', 'Section heading', '\\section{${1:Title}}\n${0}'],
  ['\\subsection', 'Subsection heading', '\\subsection{${1:Title}}\n${0}'],
  ['\\begin{equation}', 'Numbered equation', '\\begin{equation}\n  ${1:E = mc^2}\n  \\label{eq:${2:name}}\n\\end{equation}\n${0}'],
  ['\\begin{align}', 'Aligned equations', '\\begin{align}\n  ${1:a} &= ${2:b} \\\\\n  ${3:c} &= ${4:d}\n\\end{align}\n${0}'],
  ['\\begin{figure}', 'Figure with caption', '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{figures/${1:image.png}}\n  \\caption{${2:Caption}}\n  \\label{fig:${3:label}}\n\\end{figure}\n${0}'],
  ['\\begin{table}', 'Booktabs table', '\\begin{table}[htbp]\n  \\centering\n  \\caption{${1:Caption}}\n  \\label{tab:${2:label}}\n  \\begin{tabular}{${3:lcc}}\n    \\toprule\n    ${4:Col 1} & ${5:Col 2} & ${6:Col 3} \\\\\n    \\midrule\n    ${7:Val} & ${8:Val} & ${9:Val} \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}\n${0}'],
  ['\\begin{itemize}', 'Bulleted list', '\\begin{itemize}\n  \\item ${1:Item}\n\\end{itemize}\n${0}'],
  ['\\begin{enumerate}', 'Numbered list', '\\begin{enumerate}\n  \\item ${1:Item}\n\\end{enumerate}\n${0}'],
  ['\\cite', 'Bibliography citation', '\\cite{${1:key}}'],
  ['\\ref', 'Cross-reference', '\\ref{${1:label}}'],
  ['\\frac', 'Fraction', '\\frac{${1:num}}{${2:den}}'],
  ['\\sum', 'Summation', '\\sum_{${1:i=1}}^{${2:n}} ${0}'],
  ['\\int', 'Integral', '\\int_{${1:a}}^{${2:b}} ${0}\\,dx'],
];

const CM_OPTIONS: Completion[] = SNIPPETS.map(([label, detail, tpl]) =>
  snippetCompletion(tpl, { label, detail, type: 'keyword' }),
);

export function latexCompletions(context: CompletionContext) {
  const word = context.matchBefore(/\\[a-zA-Z]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return { from: word.from, options: CM_OPTIONS };
}
