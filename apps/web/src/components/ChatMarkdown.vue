<script lang="ts">
import { defineComponent, h, type VNode } from 'vue'
import { RouterLink } from 'vue-router'
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((part) => {
    if (part.startsWith('**')) return h('strong', part.slice(2, -2))
    if (part.startsWith('`')) return h('code', part.slice(1, -1))
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    if (link) {
      if (
        /^\/(positions\/[\w-]+|automation\/(conversations|calendar|approvals)|profile)\/?$/.test(
          link[2],
        )
      )
        return h(RouterLink, { to: link[2] }, () => link[1])
      if (/^https:\/\//i.test(link[2]))
        return h('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer' }, link[1])
      return link[1]
    }
    return part
  })
}
export default defineComponent({
  props: { text: { type: String, required: true } },
  setup(props) {
    return () => {
      const nodes: VNode[] = []
      let list: { kind: 'ol' | 'ul'; items: VNode[] } | null = null
      let code: string[] | null = null
      function finishCode() {
        nodes.push(h('pre', h('code', code!.join('\n'))))
        code = null
      }
      for (const line of props.text.split('\n')) {
        if (code !== null) {
          if (/^\s*```\s*$/.test(line)) finishCode()
          else code.push(line)
          continue
        }
        if (/^\s*```[^`]*$/.test(line)) {
          list = null
          code = []
          continue
        }
        const item = /^(?:(\d+)\.|[-*])\s+(.*)$/.exec(line)
        if (item) {
          const kind = item[1] ? 'ol' : 'ul'
          if (!list || list.kind !== kind) {
            list = { kind, items: [] }
            nodes.push(h(kind, kind === 'ol' ? { start: Number(item[1]) } : {}, list.items))
          }
          list.items.push(h('li', inline(item[2])))
          continue
        }
        list = null
        const heading = /^(#{1,3})\s+(.*)$/.exec(line)
        nodes.push(
          heading
            ? h(`h${heading[1].length + 2}`, inline(heading[2]))
            : line.trim()
              ? h('p', inline(line))
              : h('div', { class: 'chat-prose-break', 'aria-hidden': 'true' }),
        )
      }
      if (code !== null) finishCode()
      return h('div', { class: 'chat-markdown' }, nodes)
    }
  },
})
</script>
