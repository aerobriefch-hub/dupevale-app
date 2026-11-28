[build]
  publish = "."
  functions = "netlify/functions"

[functions]
  node_bundler = "esbuild"

[[redirects]]
  from = "/api/search-dupes"
  to = "/.netlify/functions/search-dupes"
  status = 200