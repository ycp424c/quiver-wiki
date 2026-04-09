export function buildWikiBrowserHref(pagePath: string): string {
  const params = new URLSearchParams({ page: pagePath })
  return `/?${params.toString()}`
}

export function scrollElementToTop(element: { scrollTop: number } | null | undefined): void {
  if (!element) {
    return
  }
  element.scrollTop = 0
}
