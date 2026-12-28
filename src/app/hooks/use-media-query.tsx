import { useState, useEffect } from "react"

export function useMediaQuery(query: string) {
  const getMatches = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false

  const [value, setValue] = useState(getMatches)

  useEffect(() => {
    function onChange(event: MediaQueryListEvent) {
      setValue(event.matches)
    }

    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return

    const result = window.matchMedia(query)
    setValue(result.matches)
    if (typeof result.addEventListener !== "function") {
      result.addListener(onChange)
      return () => result.removeListener(onChange)
    }
    result.addEventListener("change", onChange)

    return () => result.removeEventListener("change", onChange)
  }, [query])

  return value
}
