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
NSGradient(starting: NSColor.white, ending: NSColor(srgbRed:1, green:0.963, blue:0.855, alpha:1))!.draw(in:box, angle:-90)
guard let mark = NSImage(contentsOfFile: "public/images/storybook.svg") else {
    fatalError("无法读取绘本搭子图标")
}
context.imageInterpolation = .high
mark.draw(in:NSRect(x:168,y:206,width:688,height:612))
try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))

