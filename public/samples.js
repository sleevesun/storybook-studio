// 内置绘本不需要联网备课。每组中文按启蒙、基础、进阶三档的非空行逐一对照。
{
  const [sock,bear,train,leaf] = books
  sock.family = {
    opening:'把一只脚藏起来，露出另一只。问孩子，给两只脚穿袜子，一只够吗？',
    rhythm:'起床时声音轻快。每次没找到就摇头。到第 5 页放低声音，等孩子先发现红色，再翻页。',
    caution:'看到红色先别说出答案，也不要把小狗说成故意捣乱。最后数一数两只脚。',
    reread:'把 Where’s the other… 留给孩子接上 sock。也可以互换角色，让孩子藏东西，你来找。',
    game:'把一只干净的袜子藏在枕头旁，露出一小角。轮流说出猜想，找到后把两只袜子配成一双。',
    life:[
      {phrase:'Time to get dressed!',zh:'该穿衣服啦！',use:'早晨起床时，拿起今天要穿的衣服。'},
      {phrase:'Where’s the other sock?',zh:'另一只袜子在哪里？',use:'收衣服时一起给袜子配对。'},
      {phrase:'There it is!',zh:'在那儿呢！',use:'找到了落在沙发底下的小玩具时。'},
    ],
  }
  bear.family = {
    opening:'用手指轻敲书封，模仿小雨。问孩子听到了什么，再一起找找小熊手里的伞。',
    rhythm:'前两页用指尖打出雨声。看到淋湿的小兔后放慢，把邀请的话说得轻一点。最后抬起头，一起看彩虹。',
    caution:'看到小兔先留点时间，让孩子自己想办法。孩子靠过来，就当作他已经接受了邀请。',
    reread:'孩子做小熊，你来扮小兔。听到 Come closer 就靠近，把撑伞的动作交给孩子。',
    game:'用手臂搭一把伞，另一人轻敲膝盖当雨声。说 Come closer! 请对方躲到伞下，再交换角色。',
    life:[
      {phrase:'It’s raining!',zh:'下雨啦！',use:'准备出门时，指给孩子看窗外的雨。'},
      {phrase:'Come closer, Bunny!',zh:'小兔，靠近一点！',use:'想让孩子坐近一点时，把 Bunny 换成孩子的小名。'},
      {phrase:'You can share my umbrella.',zh:'你可以和我一起撑这把伞。',use:'下雨天，挪一挪伞，给身边的人让个位置。'},
    ],
  }

  train.family = {
    opening:'把手掌摊成一节空车厢，问孩子哪件玩具还没睡。学两声小火车，邀请它上车。',
    rhythm:'哈欠慢慢打，开车时用手拍出两下短短的节拍。每次报站都轻一点，最后把火车声变成一声长长的“嘘”。',
    caution:'小黄鸭上车时，留几秒看地毯。孩子先发现那只袜子，就跟着他的目光走，让米娅晚一点才发现。',
    reread:'请孩子当列车长。你来学小黄鸭和小狗的声音，等他报站。读过《消失的红袜子》的话，找找同一双白条纹红袜子。',
    game:'把一只空盒子当车厢。每收一件玩具就招呼它上车，到玩具箱说晚安。最后请孩子选一个特别的终点站。',
    life:[
      {phrase:'All aboard!',zh:'大家上车啦！',use:'收玩具时，把收纳筐变成一节小车厢。'},
      {phrase:'Room for one more?',zh:'还能再坐一个吗？',use:'沙发上坐满了玩偶，抱着最后一个来问问。'},
      {phrase:'Good night, Puppy.',zh:'晚安，小狗。',use:'关灯前，把 Puppy 换成孩子想道晚安的名字。'},
    ],
  }
  leaf.family = {
    opening:'请孩子用手指从小蜗牛这边走到白花那边。换成小熊的大步子，再走一回。',
    rhythm:'“小水坑”说得短，“大湖”拉得长。小船撞到石头时突然停一下，到岸后留出时间让两根小触角慢慢摇起来。',
    caution:'先等孩子发现叶尖碰到了什么。孩子想到别的过河办法，可以让手掌小船先照他的办法试一次。',
    reread:'第二遍换到小蜗牛的位置看水坑。让孩子负责说“Off you go, little boat!”或轻轻送一口风。',
    game:'摊开一只手当小船，另一只手握成石头。小船轻轻一碰就停住。等孩子吹来一阵风，绕过石头，伸出两根手指挥手道谢。',
    life:[
      {phrase:'Hop on!',zh:'上来吧！',use:'把掌心当成一艘船，请孩子的小手指坐上来。'},
      {phrase:'Let’s be the wind!',zh:'我们来当风吧！',use:'看见桌上的小纸片，一起把它吹动。'},
      {phrase:'Off you go, little boat!',zh:'出发吧，小船！',use:'洗澡时轻推玩具船，送它去浴盆的另一头。'},
    ],
  }

  function guide(p,scene,how,cue,originalZh,bridgeZh,rows,details,reply,advanced) {
    const [questionZh,yesZh,noZh,gesture,gestureZh,other,otherZh] = reply
    p.guides = rows.map((row,level)=>{
      const script=p.text[level].split('\n').filter(Boolean)
      const lines=row.split('|').map((unit,j)=>{
        const [zh,easy,use]=unit.split('~')
        return { zh, easy:easy || script[j], use:use || how }
      })
      return {scene,how,cue,originalZh,lines,detailZh:details.split('|'),bridgeZh,
        questionZh,yesZh,noZh,gesture,gestureZh,other,otherZh,review:'',characters:[]}
    })
    const [q,y,yz,n,nz,g,gz,o,oz]=advanced
    p.advancedReply={questionZh:q,yes:y,yesZh:yz,no:n,noZh:nz,gesture:g,gestureZh:gz,other:o,otherZh:oz}
  }

  guide(sock.pages[0],'早晨的阳光照进房间，米娅正在伸懒腰。','先跟米娅打招呼，再慢慢把双手举高，等孩子也伸个懒腰。','早安 → 伸懒腰 → 穿衣','早安，米娅！','先穿什么好呢？',[
    '早上好！~~每天早晨见面时轻声说。|醒醒啦，米娅！~~轻声唤醒角色。|伸个大大的懒腰！',
    '早安，米娅！~Good morning!~像叫孩子起床一样轻声说。|太阳升起来了。~Hello, sun!~拉开窗帘时说。|把胳膊高高举起来。~Arms up!|该穿衣服啦！~Let’s get dressed!~早上换下睡衣时说。',
    '阳光从窗户里洒进来了。~Here comes the sun!~手指顺着光线移动。|米娅伸了个大懒腰，手都快够到天啦。~Mia stretches up high.|她先穿什么好呢？~What goes on first?~让孩子选一件衣服。',
  ],'米娅在伸胳膊。|她的被子上有星星。|太阳照进来了。',
  ['你能像米娅一样伸懒腰吗？','哇，看你长得多高！','看我的，胳膊举高！','Up, up, up!','举高，再高！','Show me your way.','让我看看你怎么做。'],
  ['你醒来时是什么感觉？','Tell me a little more.','再给我讲讲吧。','I’m still sleepy.','我还很困呢。','What a big stretch!','好大一个懒腰！','Every morning is different.','每天早上都不一样。'])
  guide(sock.pages[1],'米娅有两只脚，手里只拿到一只袜子。','先指两只脚，再竖起一根手指。皱起眉头，等孩子发现少了一只。','两只脚 → 一只袜子 → 去找','一只红袜子。','我们去找找吧！',[
    '一只红袜子。|只有一只？~~尾音上扬，让孩子看看另一只脚。|哎呀！~~做出惊讶的表情。',
    '一只小红袜子。~One red sock.|一只脚，两只脚……~One, two!|嗯？只有一只袜子？~Just one?|另一只在哪儿？~Where is it?~找一对物品中的另一件时说。',
    '米娅有两只脚，却只找到一只袜子。~Two feet, one sock!|一只脚会暖暖的。~One warm foot!~摸摸穿上袜子的脚。|那另一只呢？~And the other one?~轻轻碰一下另一只脚。',
  ],'她有一只红袜子。|上面有两条白条纹。|她正在认真想。',
  ['你能看到几只袜子？','一只！一只红袜子。','我们一起数。一……就这么多！','Just one!','只有一只呀！','Let’s count again.','我们再数一遍。'],
  ['你平时把袜子放在哪里？','Let’s look there first.','我们先去那里找。','Mine are in a drawer.','我的放在抽屉里。','Over there? Let’s check.','在那边吗？去看看。','Let’s try your idea.','试试你的办法。'])
  guide(sock.pages[2],'玩具箱里东西很多，可没有要找的袜子。','手在空中做翻找动作。每找到一件玩具就点一下，最后摊开双手。','翻箱子 → 认玩具 → 还没找到','不在玩具箱里。','还能去哪里找呢？',[
    '在箱子里吗？~~看看盒子里藏着什么时说。|一个球！一只玩具熊！|没有袜子。',
    '在玩具箱里吗？~In the box?|来，看看里面。~Let’s look!~打开柜子或抽屉时说。|一个球、一只熊、一辆蓝色小汽车……~A ball, a bear, a car!|可是没有红袜子！~No sock!',
    '米娅往玩具箱里瞧。~Mia looks in the box.|球旁边有个红色的东西！~Something red!~先别说出是什么。|噢，原来是火箭。还是没找到袜子。~A rocket! No sock.',
  ],'小汽车是蓝色的。|一只小黄鸭正探出头。|玩具熊坐在箱子里。',
  ['能找到蓝色小汽车吗？','嘀嘀！找到了！','看，在这儿，球旁边。','Beep! A blue car!','嘀！一辆蓝色小汽车！','Let’s look at that toy, too.','我们也看看那个玩具吧。'],
  ['你最想先拿出哪个玩具？','Let’s take it out!','把它拿出来吧！','I’ll pick the ball.','我会选球。','This one? Here you go!','这个吗？给你！','We can play your way.','可以按你的玩法来。'])
  guide(sock.pages[3],'窗帘被拉开，露出了米娅的脸。','手掌遮住脸，数到三再把脸露出来。让孩子也试着躲一次。','窗帘 → 躲猫猫 → 床下','不在窗帘后面。','床底下呢？',[
    '躲猫猫！~~突然露出脸时说。|嗨，米娅！|这里没有袜子。',
    '看那块蓝色窗帘。~A blue curtain!|袜子在后面吗？~Is it there?|躲猫猫！米娅在这儿！~Peekaboo! Hi, Mia!|这里没有袜子。~No sock!',
    '米娅把窗帘拉到一边。~Mia opens the curtain.|她探出头来，这儿没袜子！~No sock here!|那只小袜子到底藏在哪儿了？~Where’s that sock?~像在自言自语，不催孩子回答。',
  ],'窗帘上有白色圆点。|窗边有红花。|米娅探出头来了。',
  ['米娅在哪里？','在那里！你找到她了！','躲猫猫！我看见她的小脸了。','There she is!','她在那儿！','Who else might be hiding?','还有谁可能藏着呢？'],
  ['还有什么能藏在窗帘后面？','Let’s peek and see!','咱们悄悄看看吧！','Maybe a little mouse.','也许有只小老鼠。','Let’s peek behind it.','咱们往后面瞧瞧。','Let’s imagine it together.','我们一起想象一下吧。'])
  guide(sock.pages[4],'米娅往床底下看，篮子里，小狗爪子下露出一点红色。','先低头往床下瞧，再慢慢把手指移向篮子。放低声音，等孩子发现那点红。','床下 → 篮子 → 一点红','不在床底下。','会是她的袜子吗？看看就知道了！',[
    '袜子在哪儿？|在床下吗？|没有袜子！|看！有个红色的东西！~Look! Red!~指到线索就停，先不说答案。',
    '另一只袜子在哪儿？~Where’s the other sock?~寻找成对的东西时说。|在床底下吗？~Under the bed?|我们看看吧！~Let’s look!|嗯……没有。它不在那儿。~Not there.|等等……我看见一点红色！~Wait! Something red!',
    '米娅趴在地上。~Mia lies down.~用手掌模拟趴下。|她往床底下看，可袜子不在那儿。~No sock under the bed.|等一下……篮子里的那点红色是什么？~What’s that red thing?',
  ],'她正趴着。|她往床底下看。|小爪子下有个红色的东西！|小狗睡得很香。',
  ['你看到红色的东西了吗？','对，就在那儿！会是她的袜子吗？','往篮子里看，有个红色的东西！','A tiny bit of red!','小小的一点红！','Let’s take a closer look.','让我们仔细看看。'],
  ['你觉得小爪子底下是什么？','Maybe! Let’s find out.','也许是哦！去看看吧。','I see a bit of red.','我看到一点红。','Right there in the basket!','就在篮子里！','That’s a good guess. Let’s see.','猜得有道理。我们看看吧。'])
  guide(sock.pages[5],'袜子就在小狗爪子下，小狗还在睡觉。','把手指放到嘴边，轻声问一问。用另一只手当小狗的爪子，慢慢露出袜子。','小声 → 爪子下 → 找到了','在那儿呢！','早安，小瞌睡虫！',[
    '嘘……小狗！|一只红袜子！|就在那儿！~~终于找到东西时，惊喜地说。',
    '嘘……小狗睡着了。~Shh… Puppy’s asleep.|它爪子下面是什么？~What’s under there?|是红色的，还有白条纹。~Red and white!|米娅的袜子在这儿！~There it is!',
    '原来小狗一直挨着米娅的袜子睡觉。~Puppy’s cuddling the sock.|看起来像个小红枕头！~A little red pillow!|怎样才能拿回袜子又不吵醒小狗呢？~Can she get it quietly?~压低声音，把主意留给孩子。',
  ],'它闭着眼睛。|它的爪子压在袜子上。|米娅看上去很惊讶。',
  ['袜子在谁那儿？','小狗那儿！它在给袜子保暖呢。','汪汪！是小狗。','Shh… a sleepy puppy.','嘘……一只困困的小狗。','Let’s check under that paw.','看看那只爪子底下吧。'],
  ['米娅怎样才能拿回袜子？','Let’s try it very gently.','轻轻地试一试。','I’d wait for him to wake up.','我会等它醒来。','Nice and slow…','轻轻地，慢慢地……','Should we wait a little?','我们要不要稍等一会儿？'])
  guide(sock.pages[6],'两只袜子终于配成一双，米娅抱住小狗。','一起点点两只脚，扭扭脚趾，最后张开双臂给一个拥抱。','一双袜子 → 暖暖的脚 → 拥抱','终于有两只红袜子啦！','我们在哪儿找到那只袜子的？',[
    '一、二！|两只红袜子！|抱一抱！~~张开手臂邀请孩子。',
    '一只红袜子。两只红袜子！~One, two!|现在两只脚都暖和啦！~Two warm feet!|谢谢你，小狗！~Thanks, Puppy!|给你一个大大的拥抱。~A big hug!',
    '米娅穿着一双配好的袜子，动了动脚趾。~Mia wiggles her toes.|她给了小帮手一个大大的拥抱。~A big hug for Puppy!|现在，他们准备好开始新的一天啦！~Ready for the day!~出门前可以这样说。',
  ],'她穿的袜子是一双。|米娅抱着小狗。|它看上去很开心。',
  ['你能动动脚趾吗？','看这些动来动去的脚趾！','我的脚趾在这儿。扭一扭！','Wiggle, wiggle!','扭呀扭！','What else can we wiggle?','我们还可以动动哪里？'],
  ['是什么让小狗这么舒服？','That does sound cozy.','听起来就很舒服。','Maybe it was the soft sock.','也许是因为那只软软的袜子。','That looks so soft!','看起来真柔软！','What else would feel cozy?','还有什么也会让它觉得舒服呢？'])
  guide(bear.pages[0],'小熊站在门边，手里拿着黄伞。','指尖轻敲两下，模仿雨滴。再用手指从门边划到黄伞上。','雨声 → 小熊 → 黄伞','','把伞撑开吧！',[
    '滴答，滴答！~~用指尖打出节拍。|下雨啦，下雨啦！|一把黄伞！',
    '滴答，滴答。滴答，滴答。|下雨啦！~Rain!~看到窗外下雨时说。|小熊抬头看天。~Bear looks up.|还好他带着黄伞！~He has an umbrella!',
    '小熊站在门边，听着雨滴的声音。~Bear listens to the rain.|他戴着围巾，拿着大黄伞。~A scarf and a yellow umbrella!|他准备好去散步啦。~Time for a walk!~穿好鞋准备散步时说。',
  ],'伞是黄色的。|小熊戴着红围巾。|雨滴落在台阶上溅起水花。',
  ['黄伞在哪里？','在那里！在小熊爪子里！','往这儿看。黄色的！','A bright yellow umbrella!','一把亮黄色的伞！','What else can you see?','你还看到什么？'],
  ['下雨天你会穿什么？','Would that keep you dry?','这样能挡雨吗？','I’d wear my boots.','我会穿靴子。','Let’s put it on!','我们穿上吧！','We could use an umbrella, too.','我们也可以用伞。'])
  guide(bear.pages[1],'小熊撑伞走在雨中，小兔的耳朵淋湿了。','先用两根手指在书上走路。见到小兔时停住，双手在头顶做垂耳朵的动作。','踩水 → 发现小兔 → 湿耳朵','','伞下能站得下两个吗？',[
    '啪嗒，啪嗒！|看！一只小兔！|哎呀，耳朵湿了！~~放轻声音，表示关心。',
    '啪嗒，啪嗒，沿着小路走。~Splash, splash!|等等！那是谁？~Who’s that?~突然看到新角色时问。|是一只小兔。~A bunny!|哎呀，她的耳朵湿了！~Wet ears!',
    '小熊踩着水坑走，忽然看见一只小白兔。~Bear sees a white bunny.|雨里只有她自己。~She’s all alone.|他能怎么帮忙呢？~Can he help?~先看看表情，别急着给答案。',
  ],'小熊踩进水坑里。|小兔的耳朵耷拉着。|小熊身上又干爽又舒服。',
  ['你能找到小兔吗？','她在那儿！她被雨淋着呢。','看那边，一只小白兔！','Oh, those wet ears!','哎呀，耳朵都湿了！','Let’s follow the raindrops.','我们顺着雨滴看看吧。'],
  ['你觉得小兔现在心情怎么样？','What makes you think so?','你是怎么看出来的？','She might feel cold.','她可能有点冷。','Look at those droopy ears.','看看那对耷拉着的耳朵。','Let’s look at her face.','我们看看她的脸。'])
  guide(bear.pages[2],'小熊挪了挪伞，给小兔腾出位置。','用手臂搭把伞，侧身让出一点位置。轻声邀请孩子靠过来，靠近就算回应了。','靠近 → 分享 → 听雨声','','听……还能听见雨声吗？',[
    '过来呀，小兔！~Come here!~招招手，留出位置。|一把伞。|两个朋友！',
    '小兔，靠近一点！~Come closer!~把孩子邀请到身边。|你可以和我一起撑这把伞。~Let’s share!~分享玩具时可以替换最后的名词。|一只小熊，一只小兔。~Bear and Bunny.|现在他俩都淋不到雨了！~Both dry!',
    '小熊把伞斜了一点，好让小兔也能站进来。~Bear moves the umbrella.|刚好能容下两个。~Room for two!~给别人让座时也能说。|听听雨点落在黄色小屋顶上的声音！~Listen to the rain!',
  ],'他们并排站着。|他俩都笑了。|伞底下很干爽。',
  ['你愿意躲到我的伞下来吗？','现在我们俩都淋不到雨了！','来，靠在我身边吧。','There’s room for you!','这里有你的位置！','We can make more room.','我们可以再挪一挪。'],
  ['你会怎么邀请小兔一起撑伞？','Let’s invite her together.','一起邀请她吧。','I’d say, “Come closer!”','我会说，靠近一点！','A little wave works, too.','招招小手也可以。','Let’s try saying it your way.','按你的说法试一试。'])
  guide(bear.pages[3],'雨停了，彩虹挂在天空中，朋友们走在一起。','先抬头，再拉长 rainbow 的声音，和孩子用手指画一道大弧线。','雨停 → 太阳 → 彩虹','','我们也能画一道彩虹吗？',[
    '雨停啦！|抬头看！~~发现高处的东西时说。|一道彩虹！',
    '雨已经停了。~No more rain!|太阳出来啦。~Here’s the sun!|抬头看，小兔！~Look up!|一道彩虹，专门送给我们的！~A rainbow for us!',
    '太阳从云后探出头。~Here comes the sun.|彩虹横跨天空。~A rainbow in the sky!|两个朋友肩并肩走回家。~They walk home together.~回家路上学他们并排走。',
  ],'彩虹横跨小山。|小熊把伞收了起来。|水坑里映出了天空。',
  ['你能指指彩虹吗？','对呀！好多颜色！','往高处看。在那儿！','What a lovely rainbow!','多美的彩虹呀！','Let’s find your favorite color.','找找你最喜欢的颜色。'],
  ['水坑里能看到什么？','Let’s look a little closer.','我们再仔细看看。','I can see the sky.','我能看到天空。','Right there in the water!','就在水里！','What if we looked up, too?','我们再抬头看看呢？'])

  guide(train.pages[0],'窗外升起一弯月亮。米娅困了，玩具熊和小黄鸭还坐在地毯上。','跟着米娅打个大哈欠。闭一会儿眼，再睁开，找找谁还没睡。','月亮 → 哈欠 → 两件玩具','月亮升起来了，玩具们却还醒着。','听！是火车声吗？',[
    '你好呀，月亮！~~抬头跟月亮打个招呼。|米娅困啦。|玩具熊和小黄鸭还没睡呢！',
    '月亮升起来了。~Hello, moon!|米娅打了个大大的哈欠。~A big yawn!~捂住嘴，等孩子也打一个。|可是玩具熊和小黄鸭还醒着。~Teddy and Duck are up!|怎么送它们上床呢？~How about a ride?',
    '月亮从窗外探头进来。~Here’s the moon.|米娅打了个哈欠，眼睛都眯上了。~Mia is sleepy.|地毯上坐着两件玩具，眼睛还睁得大大的。~Two toys, wide awake!~睁大眼睛看着玩具。',
  ],'月亮弯弯的，像在笑。|玩具熊和小黄鸭坐在地毯上。|小狗正看着玩具。',
  ['你能像米娅那样打个哈欠吗？','你这一打，我也困了。','看我把嘴巴张得大大的。','What a big yawn!','好大一个哈欠呀！','Is somebody still awake?','是不是还有谁没睡呀？'],
  ['你会怎么送玩具们去睡觉？','Let’s try it your way.','我们照你的办法试试。','I might carry them in my arms.','我想把它们抱过去。','You can show me.','你可以做给我看。','Which toy would you take first?','你会先送哪个玩具呢？'])

  guide(train.pages[1],'米娅一拉绳子，小红车就变成了晚安小火车。小狗也跑来了。','两手在身旁慢慢画圈。学米娅把手拢在嘴边，招呼大家上车。','拉车 → 汽笛 → 上车','“呜呜！请大家坐上晚安小火车！”','谁想第一个坐车？',[
    '呜呜！~~给小火车配个汽笛声。|一辆小红车！|大家上车啦！~~弯弯手指招呼乘客。',
    '呜呜！|米娅拉着她的小红车。~Pull the wagon!~手指勾起来，假装拉绳子。|这是晚安小火车！~A bedtime train!|大家上车啦！~~收玩具时可以这样招呼小乘客。',
    '米娅一拉绳子，黄轮子就转了起来。~The wheels turn.|“请大家坐上晚安小火车！”她喊道。~All aboard!|小狗跟在她身旁，小跑起来。~Here comes Puppy!~手指轻敲两下，学小狗的脚步声。',
  ],'小车里面空空的。|轮子是黄色的。|小狗的尾巴向上卷着。',
  ['你能学一学小火车的声音吗？','呜呜！我听见你的小火车了！','听我的。呜呜！','I see those wheels turning!','我看见车轮在转啦！','What sound does yours make?','你的小火车是什么声音？'],
  ['你的小火车今晚想开去哪儿？','Let’s go there together!','我们一起开过去！','Mine might go to the moon.','我的也许会开到月亮上。','That way? Off we go!','往那边吗？出发！','Can I ride with you?','我可以和你一起坐车吗？'])

  guide(train.pages[2],'玩具熊搭着车沿，身旁还留着一个空位。远处传来两声嘎嘎。','把玩具熊抱上车，拍拍旁边的空位。学两声鸭叫后先停一停。','第一站 → 空座位 → 嘎嘎声','“上车吧，小熊！还能再坐一个吗？”','我知道这是谁的声音了！',[
    '嗨，玩具熊！|上车吧！~~拍拍手边的空位。|嘎嘎！',
    '第一站，接玩具熊！~Hi, Teddy!|抱你上来。~Up you go!~帮玩偶坐上椅子时说。|还能再坐一个吗？~One more?|嘎嘎！那是谁？~Who’s that?',
    '米娅把玩具熊抱上小车，理了理它的红蝴蝶结。~In you go, Teddy!|“还能再坐一个吗？”~Room for one more?~把手往旁边挪一点。|“嘎嘎！”有个声音答道。~Quack, quack!',
  ],'玩具熊系着一个红蝴蝶结。|两只爪子搭在车沿上。|它旁边还有一个空位。',
  ['小黄鸭可以坐在哪儿？','就在玩具熊旁边，刚刚好！','看，这儿空着呢。','A seat for Duck!','给小黄鸭的座位！','Let’s see if Duck fits there.','看看小黄鸭坐在那里合不合适。'],
  ['玩具熊怎么做，就能让朋友也坐下呢？','That gives Duck some room.','这样小黄鸭就有地方坐啦。','I’d scoot over a little.','我会往旁边挪一点。','Scoot, scoot!','挪一挪，挪一挪！','Let’s ask Duck to try it.','让小黄鸭坐坐看吧。'])

  guide(train.pages[3],'小黄鸭坐到了玩具熊身边。米娅忙着数乘客，小狗忙着闻地毯上的东西。','先和米娅一起数车上的玩具。声音停在两下轻轻的嗅闻声上，等孩子自己发现画面下方的线索。','两位乘客 → 闻一闻 → 新线索','“小黄鸭，上车吧！”嗅，嗅……小狗发现了什么？','等等！小狗跑过来了！',[
    '小黄鸭，上车吧！|一、二！~~数一位就轻点一下。|嗅，嗅……',
    '小黄鸭，上车啦！~Hop in, Duck!|玩具熊，往旁边挪一挪。~Move over, Teddy.~坐在一起时，轻轻往旁边挪。|一、二。两位小乘客！~One, two!|嗅，嗅……小狗发现了什么？~What’s that?',
    '小黄鸭挨着玩具熊坐好了。~Duck sits by Teddy.|米娅数乘客时，一只红袜子滑了下来。~Off comes a sock!|一只小黑鼻头已经闻着味儿追过来了。~Sniff, sniff…~用指尖从小狗的鼻尖慢慢往下移。',
  ],'小黄鸭的嘴巴是橙色的。|米娅有一只脚光着。|小狗的鼻子快碰到袜子了。',
  ['小火车上有几件玩具？','两件！玩具熊和小黄鸭。','我们一个个点着数。一……二！','Two little passengers!','两位小乘客！','Is Puppy on the train yet?','小狗也上车了吗？'],
  ['你觉得小狗接下来会做什么？','Let’s watch Puppy and see.','咱们看看小狗会怎么做。','I think he’ll pick it up.','我猜它会把那个东西叼起来。','His nose is right there!','它的小鼻子就在那里！','Let’s follow that little nose.','咱们跟着小鼻子瞧瞧。'])

  guide(train.pages[4],'小狗叼着一只红袜子跑来了。米娅一眼就认出了那两条白条纹。','手指当小狗的脚，嗒嗒嗒地跑过来。认出袜子后笑着拍拍座位，也邀请它上车。','跑回来了 → 红袜子 → 上车','小狗又送来了一位乘客。“是我的红袜子！”','你猜这只袜子要去哪儿？',[
    '小狗来啦！|一只红袜子！|快上车！',
    '小狗跑来啦！~Here’s Puppy!|“咦，那是我的红袜子！”~My red sock!~读出认出老朋友时的惊喜。|还能再坐一个吗？~One more?|小袜子，上车啦！~Hop in, little sock!',
    '小狗嘴里叼着个软软的东西，一路小跑回来了。~Puppy has something soft.|米娅看见两条白条纹，笑了。“我的袜子！”~My sock!~用两根手指比出条纹。|“小乘客，请上车！”~All aboard!',
  ],'袜子上有两条白条纹。|小狗把尾巴翘得高高的。|玩具们在车里等着。',
  ['小狗嘴里叼着什么？','米娅的红袜子！你认出来啦！','看见那两条白条纹了吗？是一只袜子！','Right there in his mouth!','就在它嘴里！','What color is it?','它是什么颜色的？'],
  ['如果小袜子会说话，它会说什么？','I like your sock voice!','我喜欢你给袜子配的声音！','Maybe, “Wait for me!”','也许它会说“等等我！”','A little wave from the sock!','小袜子也挥了挥手！','Shall we give it a ride?','我们带它坐一趟车好吗？'])

  guide(train.pages[5],'玩具熊和小黄鸭到了玩具箱。小车上还剩一只袜子，小狗用鼻尖推了推车。','和箱子里的两位乘客挥手道晚安。沿小狗的视线找到车沿上垂下来的袜子，先不报下一站。','玩具到站 → 鼻尖推车 → 再开一站','“晚安，玩具熊。晚安，小黄鸭。”还有最后一站。','跟着小狗走吧。',[
    '玩具箱站！|晚安，玩具熊。|晚安，小黄鸭。|还有一站！~~竖起一根手指，轻声说。',
    '下一站，玩具箱！~Toy box!~把收纳的地方当作站名报出来。|晚安，玩具熊。晚安，小黄鸭。~Good night, toys.|小火车上还坐着一只小袜子。~One little sock.|袜子睡在哪里呢？~Where does it sleep?',
    '玩具熊和小黄鸭舒舒服服地挤在玩具箱里。~Good night, toys.|只剩下小袜子了。~Just the sock.|小狗用鼻子推了推小车。还有一站！~One more stop!~手指轻轻推一下手背。',
  ],'玩具箱上画着花。|小袜子垂在车沿上。|小狗轻轻推着小车。',
  ['谁还在小火车上？','小袜子！还有一站呢。','看看车沿。我看见白条纹啦！','There’s our sock!','小袜子在这儿！','Have the toys got off?','玩具们下车了吗？'],
  ['你会把小袜子送到哪里睡觉？','That sounds like a cozy spot.','听上去是个舒服的地方。','Maybe in a drawer with a friend.','也许和另一只一起睡在抽屉里。','Let’s take it over there.','我们把它送到那边吧。','Puppy has an idea, too.','小狗也有个主意。'])

  guide(train.pages[6],'米娅枕着枕头，小狗枕着红袜子。窗外的月亮还醒着。','脸颊贴着手掌，先指大枕头，再指小枕头。把最后的汽笛声拉长，轻轻收在“嘘”上。','小狗的窝 → 两个枕头 → 晚安','终点站，小狗的窝。一只小袜子，一个小枕头。','做个好梦，宝贝。',[
    '嘘……小狗睡着了。|袜子当枕头！|晚安，米娅。~~说完也闭上眼睛。',
    '终点站，小狗的窝。~Puppy’s basket.|一颗困困的小脑袋，枕着一个红红的小枕头。~A little red pillow.|晚安，米娅。晚安，小狗。~Good night.~也可以轻声加上孩子的名字。|呜……呜……嘘。~Shh…',
    '最后一站是小狗的窝。~Last stop!|米娅的头枕在枕头上，小狗的头枕在米娅的袜子上。~A sock for a pillow!~手掌先托自己的脸，再托住想象中的小狗。|连小火车也安静下来了。晚安。~Good night.',
  ],'小狗把下巴搁在袜子上。|米娅盖好了被子。|月亮还醒着呢。',
  ['你能学学小狗是怎么睡的吗？','蜷成一团，跟小狗一样。','我把脸颊放在这儿。','So still, so cozy.','安安静静，舒舒服服。','How do you like to sleep?','你喜欢怎么睡？'],
  ['窗外还有谁醒着呢？','Shall we say good night?','我们也说声晚安吗？','I can still see the moon.','我还能看见月亮。','Up there in the sky.','就在高高的天上。','Good night to them, too.','也跟它们道声晚安吧。'])

  guide(leaf.pages[0],'小蜗牛望着水坑那头的雏菊。小熊和小兔俯下身，跟着它往对岸看。','伸开拇指和食指跨过水坑，再把两根手指并拢，学蜗牛一点点往前挪。','白雏菊 → 小熊的一步 → 蜗牛的湖','','小蜗牛怎么过去呢？',[
    '小熊眼里的小水坑。~A puddle!|小蜗牛眼里的大湖！~A big lake!~把两手一下子分得远远的。',
    '小蜗牛想爬到雏菊那边。~Look at the daisies!|可是，看看这个水坑！~A puddle!|小熊一步就能跨过去……~One step!~一根手指从这边落到那边。|对小蜗牛来说，可是一整片湖呀！~A lake for Snail!',
    '小熊一步就能跨过这个水坑。~One step for Bear.|在小蜗牛眼里，这就是一片湖。~A lake for Snail!|雏菊远远地开在对岸呢！~Way over there!~伸手指向白花。',
  ],'蜗牛的棕色小壳绕着圈儿。|云朵飘在水坑里。|白色的雏菊长在水那边。',
  ['你能指指雏菊在哪儿吗？','看见啦，就在水那边！','找找白花瓣、黄花心的小花。','All the way over there!','在那么远的地方呀！','What else grows by the water?','水边还长着什么？'],
  ['为什么这个水坑在小蜗牛眼里那么大？','Let’s look from down here.','我们也趴低一点看看。','Snail is much smaller than Bear.','小蜗牛比小熊小多了。','Such a tiny step!','好小的一步呀！','How big is a step for Bear?','小熊的一步有多大呢？'])

  guide(leaf.pages[1],'小兔的爪子轻轻扶着叶尖，红叶上多了一位小乘客。','摊开手掌当红叶船，等孩子用手指慢慢爬上来，再松开另一只手让小船出发。','红叶 → 上船 → 出发','','小船漂呀漂，忽然……',[
    '红叶子。|小小船。|小蜗牛，上来吧！~Hop on!~拍拍掌心，邀请孩子伸出一根手指。',
    '小兔找到一片红叶。~A red leaf!|“小蜗牛，上来吧！”~Hop on!|小蜗牛爬上了船。~Snail is on!~一点一点地挪动手指。|出发吧，小船！~Off you go!',
    '小兔把一片红叶放到水面上。~The leaf floats.|“小蜗牛，上来吧！”小熊喊道。~Hop on, Snail!|小蜗牛一点一点地爬上船。出发喽！~Off they go!~前半句慢，后半句轻快。',
  ],'小兔碰着叶子的尖尖。|船上的小水珠闪闪发亮。|小熊用两只爪子托着脸。',
  ['小蜗牛坐在什么上面？','一片红叶！拿它做船真合适。','看看小蜗牛底下，水上漂着一片叶子。','A little leaf boat!','一艘小小的叶子船！','Could that float, too?','那个也能浮起来吗？'],
  ['还可以用什么给小蜗牛做船？','Let’s try floating it.','我们试试它能不能漂起来。','Maybe half a walnut shell.','也许半个核桃壳就行。','Just the right size!','大小刚刚好！','How would Snail get on?','小蜗牛要怎么爬上去呢？'])

  guide(leaf.pages[2],'红叶的尖尖翘了起来，小石子挡在船头。小蜗牛惊讶地张圆了嘴。','指尖碰一碰拳头，发出一声轻轻的“咚”。身子左歪、右歪，手里的船却停在原地。','咚 → 左右晃 → 卡住了','','要是有一点风就好了！',[
    '咚！~~轻碰一下手背，停住。|一块石头！|我们卡住啦！',
    '咚！叶子碰到了一块石头。~Bump! A rock!|往这边歪……~This way…~头往一边歪。|往那边歪……~That way…~换到另一边。|小船卡住了！~It’s stuck!',
    '叶子碰上了一块光滑的灰石头。~A gray rock!|小蜗牛先往左歪，再往右歪。~Left, then right.|小船晃了晃，却怎么也挪不动。~It won’t move!~让手掌晃动，手腕留在原处。',
  ],'石头顶上又圆又滑。|小蜗牛的嘴巴张成了小圆圈。|叶尖向上翘起来了。',
  ['是什么挡住了小船？','一块石头，正好挡在船头！','顺着叶尖看看，碰到了那块石头。','Right at the tip!','就在尖尖那儿！','Let’s see where the leaf stops.','看看叶子停在了哪里。'],
  ['有什么办法让小船再动起来？','Let’s try that with our hands.','我们用手比划着试试看。','Maybe a puff of air would help.','也许轻轻吹口气就行。','I see your boat moving!','我看见你的小船动起来啦！','What could the two friends do?','岸上的两个朋友能做什么呢？'])

  guide(leaf.pages[3],'小熊和小兔一起吹气。三片花瓣飞了起来，红叶船把石头甩在了身后。','先鼓起脸颊。数到三，留出一拍让孩子加入，再一起轻轻吹向手掌。','鼓起脸颊 → 数到三 → 小船动了','','快看，小船已经走了这么远！',[
    '一、二、三……~~一根一根伸出手指。|吹！|小船，走喽！',
    '“我们来当风吧！”~Let’s blow!~和孩子一起做一阵小小的风。|小熊和小兔鼓起了腮帮子。~Puffy cheeks!|一、二、三……吹！~Ready? Blow!|出发吧，小船！~Off you go!',
    '“我们来当风吧！”小兔说。“小熊，准备好了吗？”~Ready, Bear?|他们一起把三片白花瓣吹上了天。~Three petals fly up!~顺着空中的花瓣从左往右数。|红叶船绕过石头，开过去了！~Past the rock!',
  ],'两个朋友都鼓起了腮帮子。|三片白花瓣飞了过去。|小船身后留下一道道水纹。',
  ['你愿意和小熊、小兔一起吹一口气吗？','我感觉到你的风啦！小船出发喽！','伸出小手，感觉一下这阵小小的风。','Look at those cheeks!','瞧，脸颊都鼓起来啦！','Shall we try a tiny breeze?','我们来一点点微风好吗？'],
  ['你从哪里看出风往哪边吹？','Let’s follow it with a finger.','我们用手指跟着它走。','The white petals give me a clue.','白花瓣给了我一个提示。','That way, past the rock!','往那边，绕过石头！','What else is moving?','还有什么也动起来了？'])

  guide(leaf.pages[4],'小蜗牛到了雏菊底下。对岸的两只小爪子和这边的两根小触角，隔着水坑打招呼。','你先挥手，等孩子用额头上的两根手指“挥”回来。换一换，让孩子在对岸先挥手。','到岸 → 挥手 → 触角摇一摇','','再见，小小水手！',[
    '雏菊！|再见，小熊！再见，小兔！|摇呀摇！~~竖起两根手指当触角。',
    '小蜗牛终于到雏菊这边啦。~Here are the daisies!|小熊和小兔挥手说再见。~Bye, friends!|小蜗牛怎么挥手回应呢？~What about Snail?~先等等，看孩子会怎么做。|用两根摇来摇去的小触角！~Wiggle, wiggle!',
    '小蜗牛从一朵雏菊底下回头望去。~Snail looks back.|水那边，两只小爪子在挥呀挥。~Two paws wave.|两根小触角也摇呀摇。“谢谢你们，朋友们！”~Thank you, friends!~两根手指轻轻动起来。',
  ],'一朵雏菊撑起了一把小伞。|红叶漂在岸边。|小蜗牛竖起了两根触角。',
  ['你会像小蜗牛那样挥手吗？','两根摇摆的小触角！再见，小伙伴！','这是我的两根小触角。摇呀摇！','I see you waving back!','我看见你也在挥手了！','How else can we say goodbye?','还可以怎么说再见？'],
  ['小蜗牛会对两个朋友说什么？','Let’s call that across the water.','朝水那边喊给他们听吧。','I’d say, “Thank you for the ride!”','我会说“谢谢你们送我过来！”','They can see you waving.','他们看见你挥手啦。','What might Bear say back?','小熊可能会怎么回答？'])
}
