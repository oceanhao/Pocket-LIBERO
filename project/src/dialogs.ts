import {by,label,tool} from './layout.ts'
import {icon} from './icons.ts'
import type {Session} from './session.ts'
import {cards,sizeLabel} from './panel.ts'
import {tr,suites,suiteName,format} from './locale.ts'
import {asset} from './resources.ts'
import {OFFICIAL_HASH} from './weights.ts'

export const dialog=()=>by<HTMLDialogElement>('dialog')
export function show(heading:string,body:string,style=''){
  const d=dialog()
  d.className=style
  d.innerHTML=`<section class="d-head"><h2>${heading}</h2>${tool('close','X',tr('关闭','Close'))}</section>
    <section class="d-body">${body}<div class="dialog-error" id="problem" role="alert" hidden></div></section>`
  if(!d.open)d.showModal()
  d.scrollTop=0
}

export function library(s:Session,suite=s.task.key.split('-')[0]){
  show(tr('任务库','Task library'),`
    <div class="filters">${suites.map(x=>`<button data-do="filter" data-key="${x}" class="${x===suite?'active':''}" aria-pressed="${x===suite}">${suiteName(x)} · 10</button>`).join('')}</div>
    <div class="picks" id="library"></div>
    <p class="local-note">${tr('每个任务有 50 个官方初态。切换任务会重置本局并保留当前初态编号。','Each task has 50 official starts. Switching tasks resets the episode and keeps the start index.')}</p>`,'library')
  cards(by('library'),s.tasks.filter(t=>t.key.split('-')[0]===suite),s.task.key)
}

export function model(s:Session){
  const i=s.info
  show(tr('模型权重','Model weights'),`
    <button class="zone" data-do="browse">${icon('FileUp',26)}
      <strong>${tr('选择或拖入 .bin 文件','Choose or drop a .bin file')}</strong>
      <span>${tr('仅在当前浏览器中读取，文件不会上传','Read locally in this tab. Nothing is uploaded.')}</span>
    </button>
    <p>${tr('兼容项目导出的 L100v1 原生权重，支持 timeline、shared 和 mixer 动作头。最多 100,000 个参数，文件不超过 256 KiB。','Use native L100v1 exports with timeline, shared or mixer heads. Up to 100,000 parameters and 256 KiB.')}</p>
    <h3>${tr('当前模型','Active model')}</h3>
    <div class="summary">
      <span id="currentName"></span><br>
      ${format(i.parameters)} ${tr('参数','parameters')} · ${format(i.bytes)} ${tr('字节','bytes')} · ${i.shape.head}${i.shape.color?' + RGB':''}
      <code>SHA-256 · ${i.sha}</code>
    </div>
    <div class="dialog-actions">
      ${label('weights','Download',tr('下载当前权重','Save weights'),'outline')}
      ${s.builtin?'':label('restore','RotateCcw',tr('恢复网页默认模型','Web default'),'dark')}
    </div>
    <details><summary>${tr('如何导出新权重','Export a new policy')}</summary>
    <p>${tr('在本地训练仓库根目录运行以下命令。权重需要匹配这 40 条原始指令。暂不解析 PyTorch 检查点、带通道增益或额外实验层的文件。','From the training project, export a checkpoint with the same 40 instructions. PyTorch checkpoints, channel gains and extra experimental layers are unsupported.')}</p>
    <pre>python3 export.py CHECKPOINT.pt --out policy.bin --compact-stats</pre>
    <p>${tr('加载成功后复用当前任务和初态，自动清空动作历史。刷新页面恢复内置权重。','Loading resets the same task and start. Refresh the page to restore the built-in model.')}</p></details>`)
  by('currentName').textContent=s.filename
}

function browserSample(s:Session){
  if(!s.sample)return ''
  const {web,reference}=s.sample
  const conditions=[['clean',tr('无扰动','Clean')],['light',tr('换光','Relit')],['drop',tr('投放物体','Object added')]] as const
  return `<h3>${tr('两份内置权重 · 浏览器抽测','Browser sample · bundled policies')}</h3>
    <table class="score-table paired"><thead><tr><th>${tr('条件','Condition')}</th><th>${tr('网页模型','Web')}</th><th>${tr('LIBERO 基准','Reference')}</th></tr></thead>
    <tbody>${conditions.map(([k,title])=>`<tr><td>${title}</td><td>${web[k]}/40</td><td>${reference[k]}/40</td></tr>`).join('')}</tbody></table>
    <p>${tr('每列各测 40 个任务，每项只用初态 #00。第 0 步换为暖光或冷光，或投放一件物体。两份权重使用相同的干预。抽测仅反映这些场景。','Each condition covers 40 tasks on start #00 only. Both policies see the same warm or cool lighting change or a single added object at step 0. Results apply only to these trials.')}</p>
    <div class="dialog-actions">${label('comparison','Download',tr('下载 240 局对照','Download 240 trials'),'outline')}</div>`
}

export function score(s:Session){
  const log=s.log.filter(r=>r.sha===s.info.sha)
  const results=[false,true].map(disturbed=>{
    const runs=log.filter(r=>r.disturbed===disturbed)
    const n=runs.length,ok=runs.filter(r=>r.success).length
    const kind=disturbed?tr('扰动','Perturbed'):tr('无扰动','Unperturbed')
    const current=disturbed===s.disturbed?tr(' · 本局',' · current'):''
    return `<tr><td>${kind}${current}</td><td>${ok}/${n}</td><td>${n?(100*ok/n).toFixed(1)+'%':'—'}</td></tr>`
  })
  const rows=[['Spatial',472,10],['Object',499,10],['Goal',470,9],['Long',410,8]] as const
  const name=s.reference?tr('LIBERO 基准','LIBERO reference'):s.builtin?tr('网页模型','Web policy'):tr('本地模型','Your model')
  show(tr('成功率与评测范围','Evaluation details'),`
    <h3>${tr('本页记录','This session')} · ${name} · ${sizeLabel(s.info.bytes)}</h3>
    <table class="score-table"><thead><tr><th>${tr('条件','Condition')}</th><th>${tr('成功 / 总局数','Successes / runs')}</th><th>${tr('成功率','Success')}</th></tr></thead>
    <tbody>${results.join('')}</tbody></table>
    <p>${tr('只计当前权重已成功或超时的局。投放或调光后，这局一直按扰动统计。回看和中途重置不计分。','Only completed runs with these weights count. Dropping an object or changing the light marks the entire run as perturbed. Reviews and early resets do not count.')}</p>
    ${log.length?`<div class="dialog-actions">${label('results','FileDown',tr('导出两组记录','Export both groups'),'outline')}</div>`:''}
    ${browserSample(s)}
    <h3>${tr('参考权重 · 历史无扰动评测','Reference policy · unperturbed benchmarks')}</h3>
    <div class="summary">libero_native_64_time.bin
      <code>SHA-256 · ${OFFICIAL_HASH}</code>
      ${s.reference?tr('当前权重与参考权重一致。','Current weights match the reference.'):
        tr('当前权重与参考权重不同。以下成绩仅供对照。','These results apply only to the reference. Your current weights differ.')}
    </div>
    <table class="score-table"><thead><tr><th>${tr('套件','Suite')}</th><th>Python</th><th>${tr('浏览器抽测','Browser sample')}</th></tr></thead>
    <tbody>${rows.map(([suite,p,b])=>`<tr><td>${suite}</td><td>${p}/500</td><td>${b}/10</td></tr>`).join('')}
    <tr><td>${tr('合计','Total')}</td><td>1,851/2,000</td><td>37/40</td></tr></tbody></table>
    <p>${tr('92.55% 来自 Python 仿真的 40 个任务，每个任务各测 50 个官方初态。浏览器仅在 Chromium 软件渲染下抽测每个任务的初态 #00，成功 37/40 局。','The 92.55% result is from Python across all 40 tasks and 50 official starts per task. The browser sample used Chromium software rendering and only start #00 for each task, with 37/40 successes.')}</p>
    <p class="local-note">${tr('这两组历史成绩仅限无扰动场景。设备、渲染和数值差异也可能改变轨迹。','Both historical benchmarks are unperturbed. Device, rendering and numerical differences can change trajectories.')}</p>
    <div class="dialog-actions">${label('validation','Download',tr('下载 40 局明细','Download 40 trials'),'outline')}</div>`)
}

export function about(s:Session){
  const size=sizeLabel(s.info.bytes),bytes=format(s.info.bytes),params=format(s.info.parameters)
  show(tr('关于 Pocket LIBERO','About Pocket LIBERO'),`
    <p>${tr('浏览器在本机实时渲染两路相机，用已训练的权重预测动作，再由 MuJoCo 推进仿真。网页不训练模型。','Your browser renders two cameras, runs inference locally and advances the simulation with MuJoCo. No training takes place in the browser.')}</p>
    ${s.dual?`<p>${tr('标题下可以切换网页模型与 LIBERO 基准。切换会保留任务和种子，从无扰动的初态重新运行。两种模型分别计分。','Switch between the web policy and the LIBERO reference below the title. Both use the same task and seed, reset to a clean start and have separate scores.')}</p>`:''}
    <h3>${tr('试着改变下一步','Change the next move')}</h3>
    <p>${tr('点选或拖动方块、球、圆柱、可乐罐、布偶和小黄鸭。准星可指定落点，每种最多两个。拖动三维画面外圈的太阳转动光源。点击太阳可调亮度、冷暖或还原。','Click or drag a cube, ball, cylinder, cola can, doll or rubber duck. Use the crosshair to aim. Add up to two of each. Drag the sun around the scene to move the light. Click it to adjust intensity, warmth or reset.')}</p>
    <p>${tr('试着暂停后调光。点「查看变化」可对照两路相机的变化和模型重算的动作。动作输出旁的 Δ 是最近一次扰动前后，同一步两组七维动作预测的欧氏距离。','Pause and change the light. Compare shows both cameras and the recalculated action. The Δ beside the actions is the Euclidean distance between the seven controls predicted just before and after the latest change at the same step.')}</p>
    <h3>${tr('重跑同一局','Repeat a run')}</h3>
    <p>${tr('普通打开或刷新时按时间生成八位种子。种子除以 50 的余数给出官方初态编号 #00 至 #49。骰子换种子，重置保留种子并清除扰动。链接可复现任务和初态，选用内置基准时也会保留选择。自定义权重和扰动不会通过链接分享。','A fresh visit or reload generates an eight-digit seed from the clock. The seed modulo 50 selects official start #00–49. Roll the dice for a new seed. Reset keeps the seed and removes disturbances. Shared links restore the task, start and bundled reference selection. They omit custom weights and interventions.')}</p>
    <p>${tr('拖动旋转，滚轮或双指缩放。点前视或腕视相机放大。点时钟回看轨迹，选「返回当前步」回到最新画面，再按空格继续推理。','Drag to orbit, scroll or pinch to zoom. Click a camera to enlarge it. Use the clock to review the trajectory. Back to live returns to the latest step. Press Space to resume inference.')}</p>
    <div class="summary">${tr('空格 · 推理或暂停　 S · 换种子　 R · 同种子重置　 → · 单步　 F · 全屏','Space · run or pause　 S · new seed　 R · reset　 → · step　 F · full screen')}</div>
    <h3>${tr('改一个数会怎样？','What happens if you edit one number?')}</h3>
    <p>${tr('点「编辑权重」后选「试改一个数」改变 Z 轴输出偏置，或点热力图定位要改的量化整数。橙色为正，蓝色为负。每个整数乘以本层比例尺，得到推理使用的权重。','In Edit weights, choose Try one edit to change the Z output bias or click the heatmap to edit an integer. Orange means positive, blue negative. Each weight is its integer times the layer scale.')}</p>
    <p>${tr('编辑器中的 Δ 比较同一初态下原权重与草稿预测的首步动作。点「应用并运行」从同一种子重跑。可下载草稿或还原原文件。','The editor Δ compares the first actions of the loaded and draft weights on the same initial observation. Apply & run restarts the same seed. You can save the draft or restore the original file.')}</p>
    <h3>${tr(`${size} 包含什么？`,`What fits in ${size}?`)}</h3>
    <p>${tr(`当前文件共 ${bytes} 字节，包含 ${params} 个量化网络参数、比例尺、归一化数据和指令表。网页、引擎和场景资源另计。`,`The current ${bytes}-byte file includes ${params} quantized network parameters, scales, normalization data and an instruction table. The app, engine and assets are separate.`)}</p>
    ${s.info.shape.color?`<p>${tr('当前模型含 894 个自动白平衡参数。它从两路原始 RGB 中估计各自的通道增益，不读取灯光参数。调光后点「查看变化」可查看六个增益。','This model includes 894 white balance parameters. It infers six channel gains from the two raw RGB images alone. After changing the light, open Compare to see the gains.')}</p>`:''}
    ${s.reference?`<p>${tr('当前使用参考权重 libero_native_64_time.bin，参数量化为 5–7 位。训练用过教师模型，推理仅加载这份策略。','The active reference policy, libero_native_64_time.bin, uses 5–7 bit parameters. It trained with a teacher and runs on its own.')}</p>`:''}
    <p>${tr('模型根据两路 RGB、8 维本体状态和 40 条已知指令之一，预测平移、旋转和夹爪动作。三维展示视角和关键点标记不参与控制。每步推进 0.05 秒仿真时间，绿柱显示最近 48 步的推理耗时。','The policy uses two RGB views, eight proprioceptive values and one of 40 known instructions to control translation, rotation and grip. The spectator view and keypoint overlays stay out of the inputs. Each step advances 0.05 seconds of simulation. Green bars show the last 48 inference times.')}</p>
    <p class="local-note">MuJoCo 3.3.2 · robosuite · TensorFlow.js · Three.js · meshoptimizer · MINERVA</p>
    <div class="dialog-actions">${label('score','ChartNoAxesCombined',tr('评测详情','Evaluation'),'outline')}${label('licenses','BookOpen',tr('开源许可','Licenses'),'outline')}</div>`)
}

export async function licenses(){
  show(tr('开源与许可','Open source & licenses'),`
    <p>${tr('场景来自 LIBERO 和 robosuite。控制网络参考 MINERVA。感谢这些开源项目。','Environments from LIBERO and robosuite. The policy adapts MINERVA. Thanks to the open-source contributors.')}</p>
    <div class="sources">
      <a target="_blank" rel="noopener" href="https://github.com/Lifelong-Robot-Learning/LIBERO">LIBERO ↗</a>
      <a target="_blank" rel="noopener" href="https://github.com/google-deepmind/mujoco/tree/3.3.2">MuJoCo ↗</a>
      <a target="_blank" rel="noopener" href="https://github.com/ARISE-Initiative/robosuite">robosuite ↗</a>
      <a target="_blank" rel="noopener" href="https://github.com/k1000dai/MINERVA">MINERVA ↗</a>
    </div><pre id="licenseText"></pre>`)
  const el=by('licenseText')
  el.textContent=new TextDecoder().decode(await asset('licenses/NOTICE.txt'))
}

export function reportProblem(message:string){
  if(!dialog().open)show(tr('无法继续','Unable to continue'),label('reload','RotateCcw',tr('重新载入','Reload'),'outline'))
  by('problem').hidden=false
  by('problem').textContent=message
}
