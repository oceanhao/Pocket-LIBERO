import {sceneTools,sunControl} from './scene-tools.ts'
import {icon} from './icons.ts'
import {wordmark} from './wordmark.ts'
import {tr,en} from './locale.ts'

export const by=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T

export function tool(action:string,glyph:Parameters<typeof icon>[0],text:string,extra='',size=18){
  return `<button data-do="${action}" type="button" title="${text}" aria-label="${text}" class="tool ${extra}">${icon(glyph,size)}</button>`
}
export function label(action:string,glyph:Parameters<typeof icon>[0],text:string,cls=''){
  return `<button data-do="${action}" type="button" class="btn ${cls}" aria-label="${text}">${icon(glyph,17)}<span>${text}</span></button>`
}
export function toast(message:string){
  const el=document.createElement('div')
  el.className='toast'
  el.textContent=message
  by('toasts').replaceChildren(el)
  setTimeout(()=>el.remove(),3400)
}

const camera=(i:number,title:string)=>`
  <button class="cam" id="cam-${i}" data-do="cam-${i}" aria-label="${tr('放大','Enlarge ')+title}" aria-pressed="false">
    <canvas id="image-${i}" width="360" height="360"></canvas>
    <span class="caption">${title}</span>
    <span class="cam-diff" id="camDiff${i}" hidden></span>
    <span class="zoom">${icon('Expand',14)}</span>
  </button>`

export function buildLayout(){
  by('boot')?.remove()
  by('app').innerHTML=`
  <header><div class="shell nav">
    <div class="brand"><img id="mark" alt="" width="35" height="35"><span class="brand-label">${wordmark()}</span></div>
    <nav>
      ${label('about','BookOpen',tr('关于项目','About'),'link')}
      <button data-do="language" class="btn link locale" aria-label="${tr('Switch to English','切换至中文')}">${icon('Globe',17)}${tr('EN','中文')}</button>
      <span class="nav-line"></span>
      ${label('model','Upload',tr('上传权重','Load weights'),'outline')}
      ${label('share','Share2',tr('分享','Share'),'dark')}
    </nav>
  </div></header>
  <main class="shell">
    <section class="headline">
      <div>
        <h1 id="hero"></h1>
        <div class="subtitle">
          <span>${icon('Cpu',16)}${tr('浏览器本地推理 · 实时渲染','On-device inference · Live rendering')}</span>
          <div id="policySwitch" hidden role="group" aria-label="${tr('切换模型','Switch policy')}">
            <button id="policyWeb" data-do="policy-web" title="${tr('网页默认权重 · 同种子重置','Web default · reset same seed')}">${tr('网页模型','Web')}</button>
            <button id="policyLibero" data-do="policy-libero" title="${tr('原版 LIBERO 实测 92.55% · 同种子重置','92.55% in LIBERO · reset same seed')}">${tr('LIBERO 基准','LIBERO')}</button>
          </div>
          <button id="fileInfo" data-do="model" class="file-info"><span id="filename"></span><span id="fileSize" class="mono"></span>${icon('ChevronDown',15)}</button>
          <a class="repo-link" href="https://github.com/oceanhao/Pocket-LIBERO" target="_blank" rel="noopener noreferrer" title="${tr('查看源代码','View source code')}">${icon('Github',14)} GitHub ${icon('ArrowUpRight',12)}</a>
          <a class="personal-home" href="https://fayo.ai/" target="_blank" rel="noopener noreferrer" title="${tr('访问作者主页','Visit author homepage')}">fayo.ai ${icon('ArrowUpRight',14)}</a>
        </div>
      </div>
      <div class="stats">
        <button data-do="open-editor" title="${tr('编辑权重','Edit weights')}"><b id="params">—</b><span>${tr('原生参数','Parameters')}</span></button>
        <button data-do="tasks"><b>40<span class="times">×</span>50</b><span>${tr('任务 × 初态','Tasks × starts')}</span></button>
        <button data-do="score" id="statScore"></button>
      </div>
    </section>
    <div class="workspace">
      <section class="player" id="player" aria-label="${tr('机械臂仿真','Robot simulator')}">
        <div id="screen" class="screen">
          <div class="dotmap"></div>
          <canvas id="world" tabindex="0" aria-label="${tr('三维视图，拖动旋转，滚轮缩放','3D view. Drag to rotate and scroll to zoom.')}"></canvas>
          <canvas id="fullCam" hidden width="360" height="360"></canvas>
          ${sunControl()}
          <div class="hud">
            <div class="seed" title="${tr('按时间生成种子，按 S 切换。','Time-based seed. Press S to shuffle.')}">
              <label><span>${tr('种子','SEED')}</span><select id="seed" aria-label="${tr('选择随机种子','Choose seed')}"></select>${icon('ChevronDown',15)}</label>
              <button class="random" data-do="random" aria-label="${tr('换种子','New seed')}" title="${tr('换种子 (S)','New seed (S)')}">${icon('Dices',18)}<span>${tr('换一个','Shuffle')}</span></button>
            </div>
            <div class="view-tools">
              ${tool('orbit','Box',tr('自由视角','Orbit view'),'selected')}
              ${tool('focus','Focus',tr('跟随夹爪','Follow gripper'))}
              ${tool('camera-home','Scan',tr('视角复位','Recenter camera'))}
              <i></i>
              ${tool('fullscreen','Maximize',tr('全屏','Full screen'))}
            </div>
          </div>
          <button id="camBack" data-do="orbit" hidden class="btn outline">${icon('ArrowLeft',16)}${tr('返回三维视角','Back to 3D')}</button>
          <div id="orbitTip">${icon('Mouse',15)}${tr('拖动旋转 · 滚轮缩放','Drag to rotate · Scroll to zoom')}</div>
          <span id="mobileOrbitHint" hidden></span>
          <button id="mobileOrbitToggle" data-do="mobile-orbit" type="button" aria-pressed="false" hidden></button>
          <span id="camName" hidden></span>
          <div id="finish" hidden></div>
          <button data-do="place" id="placeTip" hidden></button>
          <button id="feedback" data-do="impact" hidden></button>
          <div id="loading"><div class="load-mark">${icon('LoaderCircle',24)}<span id="loadLabel">${tr('正在载入仿真','Loading simulator')}</span></div></div>
        </div>
        <div id="mobileCameras" hidden></div>
        ${sceneTools()}
        <div class="telemetry" id="telemetry" role="group" aria-label="${tr('本机计算耗时','Local timings')}">
          <div class="badge" id="status" aria-live="polite"></div>
          <canvas id="spark" width="244" height="48" title="${tr('近 48 步推理耗时','Inference time, last 48 steps')}"></canvas>
          <div class="timings">
            <span title="${tr('双相机渲染与像素读取','Render and read both cameras')}">${icon('Aperture',14)}${tr('渲染','Render')}<b id="renderMs">—</b></span>
            <span title="${tr('真实模型前向计算','Policy forward pass')}">${icon('Cpu',14)}${tr('推理','Infer')}<b id="inferMs">—</b></span>
            <span title="${tr('MuJoCo 物理步进','MuJoCo physics step')}">${icon('Box',14)}${tr('物理','Physics')}<b id="physicsMs">—</b></span>
          </div>
        </div>
        <div class="controls">
          <button data-do="play" id="play" class="btn play" disabled>${icon('Zap',18)}${tr('开始推理','Run policy')}</button>
          ${tool('restart','RotateCcw',tr('同种子重置 (R)','Reset same seed (R)'),'reset')}
          ${tool('step','StepForward',tr('单步计算 (→)','Compute one step (→)'),'next-step')}
          <div class="step-stats">
            <span class="mono" id="count"></span><span id="simtime" class="mono"></span>
          </div>
          ${tool('history','Clock',tr('回看已计算的步骤','Review computed steps'),'history')}
          <label class="speed"><select id="speed" aria-label="${tr('仿真倍率','Simulation speed')}">
            <option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option>
            <option value="2">2×</option><option value="0">${tr('全速','Max')}</option></select>${icon('ChevronDown',14)}</label>
        </div>
        <div class="seek" id="reviewStrip" hidden>
          <span>${tr('历史轨迹','History')}</span>
          <input id="seek" type="range" min="0" max="0" value="0" step="1" aria-label="${tr('回看已运行步骤','Review simulated steps')}">
          ${label('leave-history','ArrowRight',tr('返回当前步','Back to live'),'link')}
        </div>
      </section>
      <aside id="observations">
        <section class="job">
          <div class="row">
            <button class="task-chip" data-do="tasks" id="suite" aria-label="${tr('任务库','Task library')}"></button>
            <div class="twin">${tool('prev','ChevronLeft',tr('上个任务','Previous task'))}${tool('next','ChevronRight',tr('下个任务','Next task'))}</div>
          </div>
          <button data-do="tasks" class="instruction"><h2 id="taskTitle"></h2><span id="original" lang="en"></span></button>
          <button id="editCard" class="editor-teaser" data-do="edit" aria-label="${tr('编辑权重','Edit weights')}">
            <span class="row weight-window"><strong>${icon('Braces',16)}${tr('模型权重','Model weights')}</strong><span id="editHint"></span></span>
            <span class="teaser-grid" id="coefficients" aria-hidden="true"></span>
          </button>
        </section>
        <section class="sensors">
          <div class="row">
            <h3>${tr('模型视野','Policy cameras')}</h3>
            <button data-do="points" id="points" aria-pressed="false">${icon('Crosshair',15)}${tr('关键点','Keypoints')}<i></i></button>
          </div>
          <div class="views">
            ${camera(0,tr('前视','Front'))}
            ${camera(1,tr('腕视','Wrist'))}
          </div>
        </section>
        <section class="signals">
          <div class="row"><h3>${tr('动作输出','Action output')}</h3>
          <button type="button" class="latency" data-do="impact" id="impactLink" disabled>${icon('Activity',14)}<span id="latency">—</span></button></div>
          <div class="bars" id="bars"></div>
        </section>
      </aside>
      <aside id="editor" hidden aria-label="${tr('编辑权重','Weight editor')}"></aside>
    </div>
    <section class="shelf">
      <div class="row">
        <h2>${tr('试试其他任务','Try another task')}</h2>
        <button data-do="tasks" class="shelf-all">${tr('全部 40 个任务','All 40 tasks')}${icon('ArrowUpRight',17)}</button>
      </div>
      <div class="picks" id="picks"></div>
    </section>
    <section id="policyNotes" class="policy-notes" aria-labelledby="insideTitle" hidden></section>
  </main>
  <footer class="shell"><span>Pocket LIBERO <i>·</i> MuJoCo 3.3.2 <i>·</i> WebAssembly <i>·</i> <a href="https://fayo.ai/" target="_blank" rel="noopener noreferrer">fayo.ai ↗</a> <i>·</i> <a href="https://github.com/oceanhao/Pocket-LIBERO" target="_blank" rel="noopener noreferrer">GitHub ↗</a></span>
    <div><button data-do="licenses">${tr('开源许可','Licenses')}</button><button data-do="about">${tr('使用说明','How it works')}</button></div></footer>`
  by('drop').innerHTML=`<div>${icon('FileUp',34)}${tr('松开以加载本地 .bin 权重','Drop a local .bin file')}</div>`
  const n=['X','Y','Z','Rx','Ry','Rz',tr('夹爪','Grip')]
  by('bars').innerHTML=n.map((k,i)=>`<div><span><i id="bar${i}"></i></span><small>${k}</small></div>`).join('')
  by('seed').innerHTML=`<option value="custom">${tr('输入种子…','Enter seed…')}</option>`+Array.from({length:50},(_,i)=>`<option value="${i}">#${String(i).padStart(2,'0')}</option>`).join('')
  document.documentElement.lang=en?'en':'zh-CN'
}
