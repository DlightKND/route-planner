// Actual presentation functions and CSS; synthetic records only, no auth or backend.
import {readFileSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
const app=readFileSync('src/app.js','utf8');
const styles=(await build({entryPoints:['src/styles.css'],bundle:true,write:false})).outputFiles[0].text;
const themes=app.slice(app.indexOf('const THEMES='),app.indexOf('function applyTheme('));
const script=`import {installApplicationDesignSystem} from './src/ui/application-design-system.js';
installApplicationDesignSystem();
import {presenceHTML} from './src/trip-workbench.js';
${themes}
const qp=new URLSearchParams(location.search),mode=qp.get('theme')==='light'?'light':'dark';document.documentElement.dataset.theme=mode;Object.entries(THEMES[mode]).forEach(([k,v])=>document.documentElement.style.setProperty(k,v));
const jobs=[{id:'j',clients:{name:'Коммунальное предприятие · обслуживание насосной станции и оборудования на удалённом объекте'}}],crew=[{id:'e',role:'engineer',full_name:'Анна Смирнова'}],data={trip:{fact_km:128},jobIds:['j'],removed:[],stays:[{id:'s',job_id:'j',stay_from:'2026-10-05T06:00:00Z',stay_to:'2026-10-05T10:00:00Z',minutes_raw:240,minutes_mgr:240,crew_ids:['e'],crew_source:'snapshot',status:'approved'}]};
document.getElementById('trip').innerHTML='<div class="card"><h3>Выезд · присутствие</h3>'+presenceHTML(data,jobs,crew)+'</div>';
`;
const result=await build({stdin:{contents:script,resolveDir:process.cwd(),loader:'js'},bundle:true,format:'iife',write:false,minify:true});
const body='<header class="pane-head"><h2>DLIGHT · визуальная проверка</h2><p>Синтетические данные · запись отключена</p><a href="?theme=light">Светлая тема</a><a href="?theme=dark">Тёмная тема</a><a href="?role=engineer">Инженер</a><a href="?matrix=1">Размеры экранов</a></header><main class="view view-dash" id="stats"></main><main class="view view-trip" id="trip"></main><p><a href="preview-service-orders.html">Карточки задания и диспетчер</a></p>';
const matrix=`if(new URLSearchParams(location.search).has('matrix')){document.body.innerHTML='<h2>Адаптивность · реальные CSS и компоненты</h2>'+[360,390,768,1024,1440].map(w=>'<section><h3>'+w+' px</h3>'+['light','dark'].map(t=>'<iframe title="'+w+' '+t+'" width="'+w+'" height="844" src="?theme='+t+'"></iframe>').join('')+'</section>').join('');}else{${result.outputFiles[0].text}}`;
writeFileSync('dist/preview-visual-system.html','<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DLIGHT · визуальная система</title><style>'+styles+'\nbody{display:block;height:auto;overflow:auto;padding:var(--sp-4)}main.view{position:static;display:block}main[hidden]{display:none}#stats,#trip{max-width:100%;margin:auto}iframe{display:block;border:1px solid var(--line);margin-bottom:var(--sp-5)}section{overflow:auto}</style>'+body+'<script>'+matrix+'</script></html>');
console.log('Offline UI preview generated: dist/preview-visual-system.html');
