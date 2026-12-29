import {createWorker} from './worker.js'

Deno.serve(createWorker({
  url: Deno.env.get('SUPABASE_URL'),
  key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  ors: Deno.env.get('ORS_KEY'),
}))
