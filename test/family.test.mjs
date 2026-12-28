import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { lessonFingerprint, prepare } from '../lessons.mjs'
import {
  normalizeState, changesBetween, applyChanges, InvalidChange, readStage, checkGuide, effectivePage,
  attachCoach, pageSource, needsSupport, scriptLines, hasChinese, favoriteCard, formatBookMarkdown,
  compareSpeech, voiceTiming, wordsOf, sampleImages,
} from '../public/state.mjs'
import { family, coach } from './guide-fixtures.mjs'

const img = 'data:image/jpeg;base64,' + await readFile(new URL('../public/images/bear0.jpg', import.meta.url),'base64')
const input = { provider:'codex',model:'test',mode:'book',images:[img],level:1,reply:0,style:'story',ageMonths:40 }
const base = { summary:'小熊',goal:'找小熊',beats:[{number:1,title:'发现小熊',tip:'指一指'}],words:['Look at the bear.'],family }
const row = (number=1) => ({
  number,title:'小熊',original:'Bear',script:'Look at the bear.',coach:coach(),
  question:'Where is the bear?',yes:'There he is!',no:'Here he is.',bridge:'What next?',hint:'指一下。',
  details:[{label:'小熊',line:'A bear.'}],vocab:[],
})
const subset = (number,n=1,details=1) => {
  const {question,yes,no,bridge,coach} = row(number)
  coach.lines=Array.from({length:n},()=>coach.lines[0])
  coach.detailZh=Array(details).fill('一只熊。')
  return {number,coach,question,yes,no,bridge}
}
const { books: library, storyArt } = vm.runInNewContext(
  (await Promise.all(['data.js','samples.js','episodes.js','illustrations.js']
    .map(p => readFile(new URL('../public/' + p, import.meta.url), 'utf8')))).join('\n') + ';({books,storyArt})',
)

test('每一页都随应用打包，基础讲稿至少有一个词能指到画面里', async () => {
  const manifest = (await readFile(new URL('../desktop/resources.txt', import.meta.url), 'utf8')).trim().split(/\r?\n/)
  const images = Object.values(sampleImages).flat().map(id => 'public/images/' + id + '.jpg')
  assert.deepEqual(manifest.filter(p => /^public\/images\/.+\.jpg$/.test(p)).sort(), images.sort())
  for (const b of library) {
    assert.ok(storyArt.bookMarks[b.id], b.id)
    for (const [i, page] of b.pages.entries()) {
      const id = sampleImages[b.id][i]
      const points = storyArt.targets[id]
      const jpeg = await readFile(new URL('../public/images/' + id + '.jpg', import.meta.url))
      assert.equal(jpeg.readUInt16BE(0), 0xffd8, id)
      assert.ok(points.some(([word]) => new RegExp('\\b' + word + '\\b', 'i').test(page.text[1])), id)
      for (const [word, label, x, y, width, height] of points) {
        assert.ok(word && label && width > 0 && height > 0, id)
        assert.ok(x >= width/2 && x+width/2 <= 100 && y >= height/2 && y+height/2 <= 100, id + ' ' + word)
      }
    }
  }
})

test('每本内置书的图片、三档讲稿和两种互动提问均与书页对应', () => {
  assert.deepEqual(Array.from(library,b=>b.id),Object.keys(sampleImages))
  for (const b of library) {
    assert.equal(b.pages.length,sampleImages[b.id].length,b.name)
    assert.ok(sampleImages[b.id][b.cover])
    assert.ok(b.family.life.length && b.family.opening && b.family.game)
    for (const level of [0,1,2]) for (const reply of [0,2]) {
      const pages = b.pages.map((_,i)=>effectivePage(b,i,{level,reply}))
      assert.deepEqual(checkGuide(pages),[],b.name+' / '+level+' / '+reply)
      for (const [i,r] of b.pages.entries()) {
        const p=pages[i]
        assert.equal(p.line,r.text[level])
        assert.equal(p.question,reply===2?r.advanced:r.question)
        assert.equal(p.coach.lines.length,scriptLines(p.line).length)
        assert.equal(p.coach.detailZh.length,p.details.length)
        assert.equal(needsSupport(p),false,b.name+' / '+(i+1))
        for(const line of p.coach.lines) assert.ok(hasChinese(line.zh) && hasChinese(line.use) && !hasChinese(line.easy))
        for (const k of ['question','yes','no','gesture','other','bridge']) {
          assert.ok(hasChinese(p.coach[k+'Zh']) && (p[k]||p.coach[k]))
        }
      }
    }
  }
})

test('家长档位与重读建议不改变孩子听力，切换时不能误续用之前的内容',async()=>{
  const seen=[]
  for (const n of [0,1,2,3]) await prepare({...input,parentLevel:n,stage:n},async({prompt})=>{
    seen.push(JSON.parse(prompt.split('\n').at(-1)))
    return {...base,pages:[row()]}
  })
  assert.equal(new Set(seen.map(x=>x.听力)).size,1)
  for (const k of ['共读建议','家长需要']) assert.equal(new Set(seen.map(x=>x[k])).size,4)
  for (const key of ['parentLevel','stage']) {
    assert.notEqual(lessonFingerprint(input),lessonFingerprint({...input,[key]:1}))
    await assert.rejects(prepare({...input,[key]:4},()=>assert.fail('不能发送无效档位')),/检查/)
  }
})

test('共读次数按绘本和孩子分别统计，保留旧记录且第四次后使用复述建议',()=>{
  const s=normalizeState({name:'A',history:[{child:'A',bookId:'bear'},{child:'B',bookId:'bear'}]})
  assert.equal(readStage(s,'bear'),1)
  s.profiles.push({id:'b',name:'B'})
  s.history.push({profileId:'b',bookId:'bear'},{profileId:s.activeProfile,bookId:'sock'})
  assert.equal(readStage(s,'bear'),1)
  s.history.push(...Array(4).fill({profileId:s.activeProfile,bookId:'bear'}))
  assert.equal(readStage(s,'bear'),3)
  s.activeProfile='b';s.name='B'
  assert.equal(readStage(s,'bear'),2)
  assert.equal(readStage(s,'sock'),0)
})

test('编辑后逐句复用仍然对齐的译文，变更问题或原文时不显示旧答案的译文',()=>{
  const raw = {...row(),script:'Look at the bear.\nHello!',generated:true}
  raw.coach.lines.push({zh:'你好！',easy:'Hi!',use:'打招呼。'})
  raw.coach=attachCoach(raw)
  const b={id:'a',pages:[raw]}
  const p=effectivePage(b,0,{}, {text:'Hello!\nA new one.\nLook at the bear.',original:'Other',question:'Who is this?'})
  assert.deepEqual(p.coach.lines.map(x=>x?.zh),['你好！',undefined,'看小熊。'])
  assert.equal(p.coach.questionZh,'')
  assert.equal(p.coach.originalZh,'')
  assert.equal(p.coach.gesture,'')
  assert.equal(needsSupport(p),true)
  assert.equal(needsSupport(effectivePage(b,0,{}, {text:' Look at the bear.\n\nHello! '})),false)
})

test('导读检查能提示重复提问、句长、剧透、角色混用、中文或动作混入和不匹配的接话',()=>{
  const p={...row(),details:[['小黄鸭','A blue duck.']],line:'[pause] Look at the bear. In the end he wins! 提示：',lvl:0,teachLang:'en',
    yes:'Yes, a bear.',coach:{...coach(),characters:[{key:'熊',spoken:'Bear'}]}}
  const issues=checkGuide([p,{...p,coach:{...coach(),characters:[{key:'熊',spoken:'Teddy'}]}}]).map(i=>i.message).join(',')
  for (const msg of ['上一页','偏长','提前','同一角色','中文','表演指示','开放式提问','颜色']) assert.ok(issues.includes(msg),msg)
})

test('模型漏译、错行、夹带表演提示或缺失整书指南时仅重试该批一次，坏结果不会提交',async()=>{
  for(const fail of [
    x=>{x.pages[0].coach.lines=[]},x=>{x.pages[0].coach.lines[0].zh='Hello!'},
    x=>{x.pages[0].script='[whisper] Good night.'},x=>{x.pages[0].coach.gesture='指向小熊'},
    x=>{x.family.life=[]},x=>{x.pages[0].coach.detailZh=[]},
    x=>{x.family.life[0].phrase='在家说这句话'},x=>{x.family.life[0].phrase='[whisper] Look!'},
  ]) {
    let attempts=0
    await assert.rejects(prepare(input,async()=>{
      const data={...structuredClone(base),pages:[row()]};fail(data);attempts++;return data
    },undefined,undefined,{onBatch:()=>assert.fail('不可保存校验失败的结果')}),/模型返回|导读不完整/)
    assert.equal(attempts,2)
  }
})

test('旧书可以只补第 2、5 页，不发送笔记，不重写已有讲稿和接话，不接受乱序',async()=>{
  const sources=[2,5].map(number=>({number,script:'Hi!\n\nBear!',details:['A bear.'],question:'Who is it?',
    yes:'It’s Bear!',no:'Here.',bridge:'Shall we go?',note:'不应传给模型的备注'}))
  const data={...input,mode:'assist',total:6,needGuide:true,sources,images:[img,img]}
  const committed=[]
  const result=await prepare(data,async({prompt,images})=>{
    assert.ok(!prompt.includes('不应传给模型的备注'))
    assert.equal(images.length,2)
    assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).输入页码,[2,5])
    return {...base,pages:[subset(2,2),subset(5,2)]}
  },undefined,undefined,{onBatch:p=>committed.push(p)})
  assert.equal(result.pages[0].question,'Who is it?')
  assert.equal(result.pages[0].yes,'It’s Bear!')
  assert.equal(result.pages[1].bridge,'Shall we go?')
  assert.equal(result.pages[0].script,undefined)
  assert.equal(committed[0].kind,'assist')
  assert.equal(committed[0].outline.family.game,family.game)
  await assert.rejects(prepare({...data,sources:[sources[1],sources[0]]},()=>assert.fail('页码乱序禁止请求')),/检查/)
  await assert.rejects(prepare(data,async()=>({...base,pages:[subset(5,2),subset(2,2)]})),/页序/)
})

test('续跑跳过有效批次，缺少逐句提示的损坏批次按原模型重做',async()=>{
  const data={...input,resume:{outline:structuredClone(base),pages:[row()],fingerprint:lessonFingerprint(input)}}
  const cached=await prepare(data,async()=>assert.fail('有效缓存不重新请求'))
  assert.equal(cached.pages[0].script,'Look at the bear.')
  delete data.resume.pages[0].coach
  let calls=0
  const recovered=await prepare(data,async()=>{calls++;return {pages:[row()]}})
  assert.equal(calls,1)
  assert.equal(recovered.pages[0].coach.scene,coach().scene)
})

test('双端收藏同一原句只留一条，不同书页分开保存，拒绝无效设置',()=>{
  const s=normalizeState({})
  const card={bookId:'a',pageId:'b',bookName:'测试',text:'Hello!',focus:true,slot:0}
  const a=favoriteCard(card), b=favoriteCard({...card,focus:false,slot:1})
  const change=val=>changesBetween(s,{...s,favorites:[val]})
  const both=applyChanges(applyChanges(s,change(a)),change(b))
  assert.deepEqual(both.favorites,[a])
  assert.equal(applyChanges(both,change(favoriteCard({...card,pageId:'c'}))).favorites.length,2)
  for (const [key,value] of [['helpMode','bad'],['parentLevel',4],['favorites',[{id:'malformed'}]]])
    assert.throws(()=>applyChanges(s,changesBetween(s,{...s,[key]:value})),InvalidChange)
})

test('可打印小抄使用真实生效的页、接话、提醒与笔记，保留手改，移除过期译文',()=>{
  const b=library[0],s=normalizeState({level:1,reply:2})
  s.edits['sock-page-0']={text:'Hi, Mia!',note:'在这里挥手'}
  const text=formatBookMarkdown(b,s)
  for(const part of ['Hi, Mia!','在这里挥手','怎么讲','指图或做动作','家庭游戏','下次再读','I’m still sleepy.','我还很困呢。'])
    assert.ok(text.includes(part),part)
  assert.ok(!text.includes('太阳升起来了。'))
  assert.deepEqual(pageSource({script:'Hello',details:['Take it.']}).details,['Take it.'])
})

test('跟读保留重复单词和顺序、识别数字，静音不打分，有声可回听',()=>{
  assert.deepEqual(wordsOf('1, 2 — it’s red.'),['one','two',"it's",'red'])
  assert.deepEqual(compareSpeech('Go, go, little bear!','Go little bear please'),{matched:3,total:4,missed:['go'],extra:1})
  assert.deepEqual(compareSpeech('Two red socks!','2 red socks').missed,[])
  assert.deepEqual(compareSpeech('Twenty-one birds.','21 birds').missed,[])
  assert.equal(compareSpeech('Third place.','3rd place.'),null)
  assert.equal(compareSpeech('Say hello',''),null)
  assert.equal(voiceTiming(new Float32Array(16000),16000,'hello').audible,false)
  const sound=new Float32Array(24000)
  sound.fill(.07,4000,20000)
  const r=voiceTiming(sound,16000,'Good morning, little bear')
  assert.ok(r.audible)
  assert.match(r.tip,/1\.0 秒/)
})

test('空书库以小绵为默认孩子，已保存的姓名和正在用的档案保持不变', () => {
  const fresh = normalizeState()
  assert.equal(fresh.name, '小绵')
  assert.equal(fresh.profiles[0].name, fresh.name)
  assert.equal(normalizeState({ name:'小禾' }).name,'小禾')
  const family = normalizeState({
    profiles: [{ id:'p-default', name:'小禾' }, { id:'p-2', name:'豆豆' }],
    activeProfile:'p-2',
  })
  assert.equal(family.name,'豆豆')
  assert.equal(family.profiles[0].name,'小禾')
})

test('旧档案保留姓名和有效字段，缺失项补齐。拒绝不完整档案和异常字号', () => {
  const s = normalizeState({ activeProfile:'kid', profiles:[null, { id:'kid', name:'豆豆', age:'7', months:14 }], font:-5 })
  const child = { id:'kid', name:'豆豆', age:7, months:6, level:1, reply:0 }
  assert.deepEqual(s.profiles, [child])
  assert.equal(s.name, '豆豆')
  assert.equal(s.font, 1)
  for (const value of [{ id:'kid' }, ...[{ name:' ' }, { age:13 }, { months:12 }, { level:-1 }, { reply:0.5 }]
    .map(fields => ({ ...child, ...fields }))]) {
    assert.throws(() => applyChanges(s, [{ path:['profiles','kid'], before:child, value }]), InvalidChange)
  }
  for (const value of [-1, 0, '1', 999, null]) {
    assert.throws(() => applyChanges(s, [{ path:['font'], value }]), InvalidChange)
  }
  for (const value of [0.85,1,1.2,1.4]) assert.equal(applyChanges(s, [{ path:['font'], value }]).font, value)
  assert.deepEqual(s.profiles, [child])
})

test('连续语速、语气和陪读画面能独立保存，忽略损坏的偏好并拒绝无效更新', () => {
  const before = normalizeState()
  const other = normalizeState({ ...before, readerLayout:'picture' })
  const draft = normalizeState({ ...before, speed:1.03, intensity:25 })
  const merged = applyChanges(other, changesBetween(before,draft))
  assert.deepEqual([merged.speed,merged.intensity,merged.readerLayout],[1.03,25,'picture'])
  for (const [key,value] of [['speed',0],['speed',1.51],['intensity',-5],['intensity',101],['readerLayout','other']]) {
    assert.equal(normalizeState({[key]:value})[key], before[key])
    assert.throws(() => applyChanges(before,[{path:[key],value}]), InvalidChange)
  }
})
