// 内置绘本不需要联网备课。每组中文按启蒙、基础、进阶三档的非空行逐一对照。
{
  const [sock,bear] = books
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
  guide(sock.pages[4],'米娅往床底下看，篮子边露出一点红色。','先低头往床下瞧，再慢慢把手指移向篮子。放低声音，等孩子发现那点红。','床下 → 篮子 → 一点红','不在床底下。','会是她的袜子吗？看看就知道了！',[
    '袜子在哪儿？|在床下吗？|没有袜子！|看！有个红色的东西！~Look! Red!~指到线索就停，先不说答案。',
    '另一只袜子在哪儿？~Where’s the other sock?~寻找成对的东西时说。|在床底下吗？~Under the bed?|我们看看吧！~Let’s look!|嗯……没有。它不在那儿。~Not there.|等等……我看见一点红色！~Wait! Something red!',
    '米娅趴在地上。~Mia lies down.~用手掌模拟趴下。|她往床底下看，可袜子不在那儿。~No sock under the bed.|等一下……从篮子里露出来的那点红色是什么？~What’s that red thing?',
  ],'她正趴着。|她往床底下看。|有个红色的东西探出来了！|小狗睡得很香。',
  ['你看到红色的东西了吗？','对，就在那儿！会是她的袜子吗？','看篮子边上，有个红色的东西！','A tiny bit of red!','小小的一点红！','Let’s take a closer look.','让我们仔细看看。'],
  ['你觉得篮子里露出来的是什么？','Maybe! Let’s find out.','也许是哦！去看看吧。','I see a bit of red.','我看到一点红。','Right there by the basket!','就在篮子旁边！','That’s a good guess. Let’s see.','猜得有道理。我们看看吧。'])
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
}
