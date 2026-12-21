import AppKit
let size = NSSize(width:1024,height:1024)
let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1024,pixelsHigh:1024,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
let context = NSGraphicsContext(bitmapImageRep:bitmap)!
NSGraphicsContext.current = context
let box = NSBezierPath(roundedRect:NSRect(x:99,y:99,width:826,height:826),xRadius:187,yRadius:187)
NSGraphicsContext.saveGraphicsState()
let shadow=NSShadow();shadow.shadowColor=NSColor.black.withAlphaComponent(0.2);shadow.shadowBlurRadius=30;shadow.shadowOffset=NSSize(width:0,height:-16);shadow.set()
NSColor.white.setFill();box.fill()
NSGraphicsContext.restoreGraphicsState()
NSGradient(starting:NSColor.white,ending:NSColor(srgbRed:1,green:0.94,blue:0.84,alpha:1))!.draw(in:box,angle:-90)
func p(_ x:CGFloat,_ y:CGFloat)->NSPoint{NSPoint(x:512+(x-24)*13.5,y:512-(y-22)*13.5)}
let book=NSBezierPath()
book.move(to:p(24,16))
book.curve(to:p(2,10),controlPoint1:p(19,12),controlPoint2:p(9,9))
book.curve(to:p(1,15),controlPoint1:p(0,10),controlPoint2:p(1,14))
book.line(to:p(3,34))
book.curve(to:p(7,37),controlPoint1:p(3.3,36),controlPoint2:p(4,37))
book.curve(to:p(24,42),controlPoint1:p(14,37),controlPoint2:p(19,39))
book.curve(to:p(41,37),controlPoint1:p(29,39),controlPoint2:p(34,37))
book.curve(to:p(45,34),controlPoint1:p(44,37),controlPoint2:p(44.8,36))
book.line(to:p(47,15))
book.curve(to:p(46,10),controlPoint1:p(47,14),controlPoint2:p(48,10))
book.curve(to:p(24,16),controlPoint1:p(39,9),controlPoint2:p(29,12))
book.close()
NSGradient(starting:NSColor(srgbRed:1,green:0.51,blue:0.3,alpha:1),ending:NSColor(srgbRed:0.94,green:0.26,blue:0.12,alpha:1))!.draw(in:book,angle:-90)
for x in [15,33]{ let c=p(CGFloat(x),23); NSColor.white.setFill();NSBezierPath(ovalIn:NSRect(x:c.x-24,y:c.y-34,width:48,height:68)).fill() }
let smile=NSBezierPath();smile.move(to:p(20,27));smile.curve(to:p(28,27),controlPoint1:p(22,30.8),controlPoint2:p(26,30.8));smile.lineWidth=30;smile.lineCapStyle = .round;NSColor.white.setStroke();smile.stroke()
for (x,y,s,color):(CGFloat,CGFloat,CGFloat,NSColor) in [(24,11,12,.systemOrange),(21,11,-8,NSColor(srgbRed:1,green:0.46,blue:0.26,alpha:1))]{
 let leaf=NSBezierPath();leaf.move(to:p(x,y));leaf.curve(to:p(x+s,1),controlPoint1:p(x,y-6),controlPoint2:p(x+s*0.5,1));leaf.curve(to:p(x,y),controlPoint1:p(x+s,7),controlPoint2:p(x+s*0.6,y));color.setFill();leaf.fill()
}
try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))

