declare module 'markdown-it-footnote'

declare module 'markdown-it/lib/rules_block/list.mjs' {
  import type { RuleBlock } from 'markdown-it/lib/parser_block.mjs'
  const list: RuleBlock
  export default list
}
declare module 'markdown-it/lib/rules_block/lheading.mjs' {
  import type { RuleBlock } from 'markdown-it/lib/parser_block.mjs'
  const heading: RuleBlock
  export default heading
}

declare module 'markdown-it/lib/rules_inline/image.mjs' {
  import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs'
  export default function parseImage(state: StateInline, silent: boolean): boolean
}

declare module 'markdown-it/lib/rules_inline/link.mjs' {
  import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs'
  export default function parseLink(state: StateInline, silent: boolean): boolean
}
