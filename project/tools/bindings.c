// A narrow C ABI for the official MuJoCo 3.3.2 physics engine. The caller supplies
// precompiled, first-party scenes. Model uploads never reach mj_loadModelBuffer.
#include <emscripten.h>
#include <stdint.h>
#include <stdlib.h>
#include <mujoco/mujoco.h>
#include "engine/engine_io.h"

typedef struct {
  uint32_t fields[32];
  mjModel* m;
  mjData* d;
  mjtNum jac[];
} World;

#define PTR(x) ((uint32_t)(uintptr_t)(x))
#define API EMSCRIPTEN_KEEPALIVE

API World* world_create(const void* bytes, int length) {
  mjModel* m = mj_loadModelBuffer(bytes, length);
  if (!m) return NULL;
  mjData* d = mj_makeData(m);
  World* w = calloc(1, sizeof(World) + m->nv * 6 * sizeof(mjtNum));
  if (!d || !w) {
    if (d) mj_deleteData(d);
    mj_deleteModel(m);
    free(w);
    return NULL;
  }
  w->m = m;
  w->d = d;
  const uint32_t f[] = {
    m->nq, m->nv, m->nbody, m->nsite, m->ncam, m->nM, m->nu,
    PTR(m->body_pos), PTR(m->body_quat), PTR(m->dof_Madr), PTR(m->actuator_ctrlrange),
    PTR(d->qpos), PTR(d->qvel), PTR(d->qacc_warmstart), PTR(d->qfrc_bias), PTR(d->qM),
    PTR(d->ctrl), PTR(d->xpos), PTR(d->xquat), PTR(d->site_xpos), PTR(d->site_xmat),
    PTR(d->cam_xpos), PTR(d->cam_xmat), PTR(&d->time), PTR(w->jac),
  };
  for (int i = 0; i < sizeof(f) / sizeof(*f); i++) w->fields[i] = f[i];
  return w;
}

API void world_destroy(World* w) {
  mj_deleteData(w->d);
  mj_deleteModel(w->m);
  free(w);
}

API void world_forward(World* w) { mj_forward(w->m, w->d); }
API void world_step(World* w) { mj_step(w->m, w->d); }
API void world_reset(World* w) { mj_resetData(w->m, w->d); }
API void world_jacobian(World* w, int site) {
  mj_jacSite(w->m, w->d, w->jac, w->jac + 3 * w->m->nv, site);
}
API int world_contacts(World* w) { return w->d->ncon; }
API int world_pair(World* w, int i) {
  const mjContact* c = w->d->contact + i;
  return c->geom[0] | (c->geom[1] << 16);
}
API int world_peak(World* w) { return w->d->maxuse_arena; }
API int world_warning(World* w) {
  for (int i = 0; i < mjNWARNING; i++) if (w->d->warning[i].number) return i+1;
  return 0;
}
API int version(void) { return mj_version(); }
