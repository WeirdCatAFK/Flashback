function getCSSVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function readGraphPalette() {
  return {
    nodes: {
      Document: getCSSVar('--color-graph-document'),
      Folder: getCSSVar('--color-graph-folder'),
      Flashcard: getCSSVar('--color-graph-flashcard'),
      Tag: getCSSVar('--color-graph-tag'),
      Deck: getCSSVar('--color-graph-deck'),
    },
    links: {
      connection: getCSSVar('--color-graph-folder'),
      disconnection: getCSSVar('--color-graph-disconnect'),
      inheritance: getCSSVar('--color-graph-inherit'),
      tag: getCSSVar('--color-graph-tag'),
      reference: getCSSVar('--color-graph-flashcard'),
      deck: getCSSVar('--color-graph-deck'),
      link: getCSSVar('--color-graph-link'),
    },
    edge: getCSSVar('--color-graph-edge'),
    bg: getCSSVar('--color-graph-bg'),
    label: getCSSVar('--color-graph-label'),
    outline: getCSSVar('--color-graph-outline-on') === 'off' ? null : getCSSVar('--color-graph-outline'),
    ring: getCSSVar('--color-graph-ring-on') === 'off' ? null : getCSSVar('--color-graph-ring'),
    linkStyle: getCSSVar('--color-graph-link-style') || 'neutral',
  };
}
