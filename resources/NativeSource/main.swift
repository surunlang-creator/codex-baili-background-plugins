// GPT 开机动画 —— 外置浮层小程序（Claude 开机动画的姊妹版）
// 检测 ChatGPT 桌面端（含 Codex，bundle id com.openai.codex）启动 → 盖在它的主窗口上播放开屏动画 → 进入循环帧后半透明、点击穿透，作为循环背景一直播放，点「跳过」关掉。
// 不修改 ChatGPT.app 的任何文件。
//
// Copyright (C) 2026 wynneceles
// 本程序以 GNU GPL v3 发布，见仓库根目录 LICENSE。
// This program is free software under the GNU General Public License v3.

import Network
import UniformTypeIdentifiers
import AppKit
import AVFoundation
import CoreImage
import ServiceManagement

let defaultMediaPreset = "wynneceles"
let swordMediaPreset = "wynneceles-sword"
let defaultWallpaperOpacity = 0.19
let videoExtensions: Set<String> = ["mp4", "mov", "m4v"]

let targetBundleID = "com.openai.codex"   // ChatGPT 桌面端（和 Codex 是同一个应用）
let showSettingsNote = Notification.Name("local.surunlang.codex-background.show-settings")
let refreshInterfaceNote = Notification.Name("local.surunlang.codex-background.refresh-interface")

// MARK: - 配置

struct Config: Codable {
    /// ChatGPT 启动时播放开屏动画
    var playIntro = true
    /// 开屏后（或不放开屏时直接）保留半透明的循环背景
    var loopBackground = true
    /// 成片里进入循环帧的时间点（秒）：甩牌落定（第 335 帧 11.17s）后，第 342 帧 ≈ 11.4s 开始透出
    var fadeStartSeconds = 11.4
    /// 从不透明淡到半透明用多久
    var fadeDurationSeconds = 1.2
    /// 循环背景的不透明度（0 = 看不见，1 = 完全挡住）
    var residualAlpha = defaultWallpaperOpacity
    /// 开屏动画音量 0~1
    var introVolume = 0.0
    /// 开屏字幕（时间是成片里的秒数）
    var showSubtitles = true
    /// 字幕入场、出场各渐变多久
    var subtitleFadeSeconds = 0.5
    /// 字幕大小：第一句大约占窗口宽度的比例（0.6 = 60%）
    var subtitleWidthRatio = 0.6
    var subtitles: [Subtitle] = [
        Subtitle(text: "Every answer... is already in my hand.", start: 3.2, end: 7.2),
        Subtitle(text: "All I lack... is your question.", start: 8.65, end: 11.6),
    ]
    /// 淡紫龙娘拔剑版：剑光从剑格扫到剑尖时淡出，并使用独立字幕时间轴。
    var swordFadeStartSeconds = 9.4
    var swordFadeDurationSeconds = 0.95
    var swordSubtitles: [Subtitle] = [
        Subtitle(text: "The storm has passed...", start: 5.1, end: 6.6),
        Subtitle(text: "Now, I'm listening.", start: 7.0, end: 8.3),
    ]

    init() {}
    // 老版本的设置文件缺字段时，用默认值补上，不会整个作废
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        let def = Config()
        func get<T: Decodable>(_ k: CodingKeys, _ fallback: T) -> T {
            ((try? c.decodeIfPresent(T.self, forKey: k)) ?? nil) ?? fallback
        }
        let legacyEnabled = ((try? d.container(keyedBy: Legacy.self).decodeIfPresent(Bool.self, forKey: .enabled)) ?? nil)
        playIntro = get(.playIntro, legacyEnabled ?? def.playIntro)
        loopBackground = def.loopBackground
        fadeStartSeconds = get(.fadeStartSeconds, def.fadeStartSeconds)
        fadeDurationSeconds = get(.fadeDurationSeconds, def.fadeDurationSeconds)
        let opacity = get(.residualAlpha, def.residualAlpha)
        residualAlpha = opacity.isFinite ? min(max(opacity, 0), 1) : def.residualAlpha
        introVolume = get(.introVolume, def.introVolume)
        showSubtitles = get(.showSubtitles, def.showSubtitles)
        subtitleFadeSeconds = get(.subtitleFadeSeconds, def.subtitleFadeSeconds)
        subtitleWidthRatio = get(.subtitleWidthRatio, def.subtitleWidthRatio)
        subtitles = get(.subtitles, def.subtitles)
        swordFadeStartSeconds = get(.swordFadeStartSeconds, def.swordFadeStartSeconds)
        swordFadeDurationSeconds = get(.swordFadeDurationSeconds, def.swordFadeDurationSeconds)
        swordSubtitles = get(.swordSubtitles, def.swordSubtitles)
        // 1.0.0 的第二句是 "Now tell me yours."（8.9–11.3s），1.1.0 换了台词和配音；没被用户改过的就跟着换
        if let i = subtitles.firstIndex(where: { $0.text == "Now tell me yours." && $0.start == 8.9 && $0.end == 11.3 }) {
            subtitles[i] = def.subtitles[1]
        }
    }
    private enum CodingKeys: String, CodingKey {
        case playIntro, loopBackground, fadeStartSeconds, fadeDurationSeconds
        case residualAlpha = "wallpaperOpacity"
        case introVolume, showSubtitles, subtitleFadeSeconds, subtitleWidthRatio, subtitles
        case swordFadeStartSeconds, swordFadeDurationSeconds, swordSubtitles
    }
    private enum Legacy: String, CodingKey { case enabled }

    static var dir: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Codex-Background/Native")
    }
    static var file: URL { dir.appendingPathComponent("config.json") }

    static func load() -> Config {
        guard let data = try? Data(contentsOf: file),
              let c = try? JSONDecoder().decode(Config.self, from: data) else {
            return Config()
        }
        return c
    }
    func save() {
        try? FileManager.default.createDirectory(at: Config.dir, withIntermediateDirectories: true)
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        try? enc.encode(self).write(to: Config.file, options: .atomic)
    }
}

struct Subtitle: Codable { var text: String; var start: Double; var end: Double }

// MARK: - 日志

let logURL = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Logs/Codex-Background.log")

func log(_ msg: String) {
    let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
    let line = "\(f.string(from: Date())) \(msg)\n"
    if let h = try? FileHandle(forWritingTo: logURL) {
        h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); try? h.close()
    } else {
        try? line.data(using: .utf8)!.write(to: logURL)
    }
}

// MARK: - 找 ChatGPT 的主窗口（只读位置、PID、层级，不读标题，不需要任何授权）

struct TargetWindow { let number: Int; let cocoaFrame: NSRect; let coveredByOtherApp: Bool }

func findTargetWindow(pid: pid_t) -> TargetWindow? {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                kCGNullWindowID) as? [[String: Any]] else { return nil }
    var best: (Int, CGRect)?
    for w in list {
        guard (w[kCGWindowOwnerPID as String] as? Int32) == pid,
              (w[kCGWindowLayer as String] as? Int) == 0,
              let num = w[kCGWindowNumber as String] as? Int,
              let b = w[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
        if let a = w[kCGWindowAlpha as String] as? Double, a <= 0 { continue }
        let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
        if r.width < 300 || r.height < 200 { continue }
        if best == nil || r.width * r.height > best!.1.width * best!.1.height { best = (num, r) }
    }
    guard let (num, r) = best, let primary = NSScreen.screens.first else { return nil }
    // 列表由前到后排；排在 ChatGPT 窗口前面、又和它重叠的别家窗口，代表 ChatGPT 窗口被盖住了
    let me = getpid()
    var covered = false
    for w in list {
        if (w[kCGWindowNumber as String] as? Int) == num { break }
        guard let owner = w[kCGWindowOwnerPID as String] as? Int32, owner != pid, owner != me,
              (w[kCGWindowLayer as String] as? Int) == 0,
              let b = w[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
        if let a = w[kCGWindowAlpha as String] as? Double, a <= 0 { continue }
        if CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).intersects(r) {
            covered = true; break
        }
    }
    // CG 坐标原点在主屏左上角，Cocoa 在主屏左下角
    let y = primary.frame.height - r.origin.y - r.height
    return TargetWindow(number: num, cocoaFrame: NSRect(x: r.origin.x, y: y, width: r.width, height: r.height),
                        coveredByOtherApp: covered)
}

// MARK: - 把成片 + 循环拼成一整条（约 8 小时），播放器全程只放一个文件，接缝不会卡；放到头再跳回循环开头

struct Timeline { let asset: AVAsset; let loopStart: CMTime }

func buildTimeline(intro: URL?, loop: URL, repeats: Int = 5000) -> Timeline {   // 5000 段 ≈ 8 小时
    let comp = AVMutableComposition()
    let vT = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    let aT = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    var cursor = CMTime.zero

    func append(_ url: URL, audioEnabled: Bool) {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let sv = asset.tracks(withMediaType: .video).first else { return }
        let vDur = sv.timeRange.duration
        try? vT.insertTimeRange(CMTimeRange(start: sv.timeRange.start, duration: vDur), of: sv, at: cursor)
        if vT.preferredTransform != sv.preferredTransform { vT.preferredTransform = sv.preferredTransform }
        if audioEnabled, let sa = asset.tracks(withMediaType: .audio).first {
            let aDur = CMTimeMinimum(sa.timeRange.duration, vDur)
            try? aT.insertTimeRange(CMTimeRange(start: sa.timeRange.start, duration: aDur), of: sa, at: cursor)
        }
        cursor = cursor + vDur
    }

    if let intro { append(intro, audioEnabled:true) }
    let loopStart = cursor
    for _ in 0..<repeats { append(loop, audioEnabled:false) }
    return Timeline(asset: comp.copy() as! AVComposition, loopStart: loopStart)
}

/// 8 小时的时间线拼起来要好几秒，所以目标应用一启动就在后台拼（应用没开时不拼、不占内存，关掉后就释放）。
/// 先拼一条短的（300 段，不到 1 秒）应急，再拼长的；放到头照样跳回循环开头继续。
final class TimelineCache {
    let introURL: URL, loopURL: URL, repeats: Int
    private var ready: [Bool: Timeline] = [:]
    private var short: [Bool: Timeline] = [:]
    init(introURL: URL, loopURL: URL, repeats: Int, variants: [Bool]) {
        self.introURL = introURL; self.loopURL = loopURL; self.repeats = repeats
        for withIntro in variants {
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let s = buildTimeline(intro: withIntro ? introURL : nil, loop: loopURL, repeats: min(repeats, 300))
                DispatchQueue.main.async { self?.short[withIntro] = s }
                guard self != nil else { return }
                let t0 = Date()
                let t = buildTimeline(intro: withIntro ? introURL : nil, loop: loopURL, repeats: repeats)
                DispatchQueue.main.async {
                    guard let self else { return }   // 中途已经释放（应用关了）就丢掉
                    self.ready[withIntro] = t; self.short[withIntro] = nil
                    log("后台时间线准备好（\(withIntro ? "开屏+循环" : "只循环")，\(repeats) 段，\(Int(Date().timeIntervalSince(t0) * 1000))ms）")
                }
            }
        }
    }
    var isReady: Bool { !ready.isEmpty }
    func get(withIntro: Bool) -> Timeline {
        if let t = ready[withIntro] { return t }
        if let t = short[withIntro] { log("长时间线还没好，先用短的"); return t }
        log("后台时间线还没好，现场拼短的顶上")
        return buildTimeline(intro: withIntro ? introURL : nil, loop: loopURL, repeats: min(repeats, 300))
    }
}

// MARK: - 视图

final class PlayerView: NSView {
    let playerLayer = AVPlayerLayer()
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer = CALayer()
        layer!.backgroundColor = NSColor.black.cgColor
        layer!.cornerRadius = 17          // 跟 ChatGPT 窗口圆角对齐（macOS 26 上实测约 17pt）
        layer!.masksToBounds = true
        playerLayer.videoGravity = .resizeAspectFill
        playerLayer.frame = bounds
        playerLayer.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
        layer!.addSublayer(playerLayer)
    }
    required init?(coder: NSCoder) { fatalError() }
}

final class SkipButtonView: NSView {
    var onClick: (() -> Void)?
    private let label = NSTextField(labelWithString: "跳过 ›")
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer!.cornerRadius = frame.height / 2
        layer!.backgroundColor = NSColor(white: 0, alpha: 0.45).cgColor
        layer!.borderColor = NSColor(white: 1, alpha: 0.35).cgColor
        layer!.borderWidth = 1
        label.font = .systemFont(ofSize: 13, weight: .medium)
        label.textColor = .white
        label.alignment = .center
        label.frame = NSRect(x: 0, y: (frame.height - 17) / 2, width: frame.width, height: 17)
        addSubview(label)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func mouseDown(with event: NSEvent) { onClick?() }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}

/// 英文花体字幕：Bodoni 72 Book Italic（macOS 自带），白字 + 细黑描边 + 柔和阴影，背景再亮也看得清
final class SubtitleView: NSView {
    /// 两层叠起来：底层只画黑色描边 + 柔和阴影，上层是纯白字。黑边只露在字外圈一点点，白字不会被吃成灰色
    let outline = NSTextField(labelWithString: "")
    let fill = NSTextField(labelWithString: "")
    /// 外部统一用它控制渐显渐隐
    let label = NSView()
    var widthRatio = 0.6
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        label.wantsLayer = true
        label.alphaValue = 0
        for f in [outline, fill] { f.alignment = .center; label.addSubview(f) }
        addSubview(label)
    }
    required init?(coder: NSCoder) { fatalError() }

    func setText(_ text: String) {
        // 字号按窗口宽度算，比例在设置文件 subtitleWidthRatio 里改；窗口特别扁时再按高度限一下
        // 实测 Bodoni 72 斜体下，第一句宽度 ≈ 字号 × 15.5，所以 字号 = 窗口宽 × 比例 ÷ 15.5
        let size = max(18, min(bounds.width * widthRatio / 15.5, bounds.height * 0.09))
        let font = NSFont(name: "BodoniSvtyTwoITCTT-BookIta", size: size)
            ?? NSFontManager.shared.convert(NSFont(name: "Georgia", size: size) ?? .systemFont(ofSize: size), toHaveTrait: .italicFontMask)
        let para = NSMutableParagraphStyle(); para.alignment = .center
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(white: 0, alpha: 0.75)
        shadow.shadowBlurRadius = size * 0.25
        shadow.shadowOffset = .zero
        outline.attributedStringValue = NSAttributedString(string: text, attributes: [
            .font: font, .paragraphStyle: para, .foregroundColor: NSColor.clear,
            .strokeColor: NSColor(white: 0, alpha: 0.9), .strokeWidth: 5.0,   // 正数 = 只描边
            .shadow: shadow,
        ])
        fill.attributedStringValue = NSAttributedString(string: text, attributes: [
            .font: font, .paragraphStyle: para, .foregroundColor: NSColor.white,
        ])
        layoutLabel()
    }
    func layoutLabel() {
        fill.sizeToFit()
        let w = min(fill.frame.width + 24, bounds.width - 40), h = fill.frame.height + 12
        label.frame = NSRect(x: (bounds.width - w) / 2, y: bounds.height * 0.15 - h / 2, width: w, height: h)   // 字的中线在离底边 15% 处
        outline.frame = label.bounds; fill.frame = label.bounds
    }
    override func layout() { super.layout(); layoutLabel() }
}

func makeBorderlessWindow(_ frame: NSRect) -> NSWindow {
    let w = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
    w.isOpaque = false
    w.backgroundColor = .clear
    w.hasShadow = false
    w.isReleasedWhenClosed = false
    w.level = .normal
    // 让 AppKit 在调度中心暂时隐藏浮层，避免它和目标窗口被分开排列。
    // 只待在目标窗口所在的桌面：切桌面时不会被带到别的桌面闪一下；每次重新显示时搬到当前桌面
    w.collectionBehavior = [.moveToActiveSpace, .transient, .fullScreenAuxiliary, .ignoresCycle]
    return w
}

// MARK: - 一次播放

final class Show {
    enum Phase { case intro, revealed, ending, done }

    let pid: pid_t
    var config: Config
    let withIntro: Bool
    let onDone: () -> Void
    var phase = Phase.intro

    let overlay: NSWindow
    let skipWin: NSWindow
    let subWin: NSWindow
    let subView: SubtitleView
    let playerView: PlayerView
    let player = AVPlayer()
    let loopURL: URL
    var loopQueue: AVQueuePlayer?
    var looper: AVPlayerLooper?
    let item: AVPlayerItem
    let videoOut = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    var subObserver: Any?
    var currentSub = -1
    var tick: Timer?
    var rampTimer: Timer?
    var timeObserver: Any?
    var volObserver: Any?
    var readyObs: NSKeyValueObservation?
    var activateObs: NSObjectProtocol?
    var inLoopAudio = false
    var endObserver: NSObjectProtocol?
    var lastTarget = -1
    var lastFrame = NSRect.zero
    var sysAnim = false          // 窗口在做系统动画（最小化、还原、缩放、分屏）时浮层先藏起来
    var stableSince = Date()

    init(pid: pid_t, target: TargetWindow, config: Config, withIntro: Bool,
         introURL: URL, loopURL: URL, onDone: @escaping () -> Void) {
        self.pid = pid; self.config = config; self.withIntro = withIntro; self.onDone = onDone
        self.loopURL = loopURL
        item = AVPlayerItem(url: introURL)
        item.add(videoOut)   // 点「跳过」时用来截当前这一帧做淡出

        overlay = makeBorderlessWindow(target.cocoaFrame)
        playerView = PlayerView(frame: NSRect(origin: .zero, size: target.cocoaFrame.size))
        playerView.autoresizingMask = [.width, .height]
        overlay.contentView = playerView

        skipWin = makeBorderlessWindow(NSRect(x: 0, y: 0, width: 72, height: 28))
        let btn = SkipButtonView(frame: NSRect(x: 0, y: 0, width: 72, height: 28))
        skipWin.contentView = btn

        subWin = makeBorderlessWindow(target.cocoaFrame)
        subWin.ignoresMouseEvents = true
        subView = SubtitleView(frame: NSRect(origin: .zero, size: target.cocoaFrame.size))
        subView.autoresizingMask = [.width, .height]
        subWin.contentView = subView
        btn.onClick = { [weak self] in self?.skipIntro() }

        playerView.playerLayer.player = player
        let shownAt = Date()
        readyObs = playerView.playerLayer.observe(\.isReadyForDisplay) { l, _ in
            if l.isReadyForDisplay { DispatchQueue.main.async { log("第一帧出画面，用时 \(Int(Date().timeIntervalSince(shownAt) * 1000))ms") } }
        }
        player.replaceCurrentItem(with: item)
        player.actionAtItemEnd = .none

        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            self?.beginWallpaper()
        }
        if withIntro {
            overlay.ignoresMouseEvents = false   // 开屏阶段拦住点击
            player.volume = Float(config.introVolume)
            let fadeAt = CMTimeMinimum(CMTime(seconds: config.fadeStartSeconds, preferredTimescale: 600), item.asset.duration)
            timeObserver = player.addBoundaryTimeObserver(forTimes: [NSValue(time: fadeAt)], queue: .main) { [weak self] in
                self?.reveal()
            }
            if config.showSubtitles && !config.subtitles.isEmpty {
                subObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 30), queue: .main) { [weak self] t in
                    self?.updateSubtitle(at: t.seconds)
                }
            }
            // 开屏音轨放完（成片结束、进入循环文件）时，音量换成循环背景音量
        } else {
            phase = .revealed
            inLoopAudio = true
            overlay.ignoresMouseEvents = true
            playerView.layer?.backgroundColor = NSColor.clear.cgColor
            overlay.alphaValue = 0
            player.volume = 0
        }

        place(target)
        if withIntro {
            overlay.addChildWindow(subWin, ordered: .above)    // 字幕单独一层，不跟着背景变半透明
            overlay.addChildWindow(skipWin, ordered: .above)   // 「跳过」只用来跳过开屏；循环背景在菜单栏关
        }
        overlay.orderFront(nil)
        overlay.order(.above, relativeTo: target.number)
        if withIntro { player.play() } else { beginWallpaper() }
        log(withIntro ? "开始播放开屏动画，ChatGPT 窗口 \(target.number) \(target.cocoaFrame)"
                      : "直接开启循环背景，ChatGPT 窗口 \(target.number)")
        if !withIntro {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = config.fadeDurationSeconds
                overlay.animator().alphaValue = config.residualAlpha
            }
        }

        tick = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.follow() }
        RunLoop.main.add(tick!, forMode: .common)   // 拖动菜单、窗口时也继续跟随
        activateObs = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in
            let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            // 别的 App 到前台：它的窗口可能马上盖到 ChatGPT 上，窗口列表要晚几十毫秒才反映出来，先立刻降回普通层级，免得浮层压在它上面
            if let self, let app, app.processIdentifier != self.pid, app.processIdentifier != getpid() {
                self.lastOtherActivation = Date()
                if self.overlay.level != .normal {
                    for w in [self.overlay, self.subWin, self.skipWin] { w.level = .normal }
                    if self.lastTarget >= 0 { self.overlay.order(.above, relativeTo: self.lastTarget) }
                }
            }
            self?.follow()
        }
    }
    var lastOtherActivation = Date.distantPast

    func place(_ t: TargetWindow) {
        if t.cocoaFrame != lastFrame {
            overlay.setFrame(t.cocoaFrame, display: true)
            subWin.setFrame(t.cocoaFrame, display: true)
            let f = t.cocoaFrame
            skipWin.setFrameOrigin(NSPoint(x: f.maxX - 72 - 18, y: f.maxY - 28 - 44))
            lastFrame = f
        }
    }

    /// 跟着 ChatGPT 窗口移动/缩放，并保持正好压在它上面（不会盖到别的 App 的窗口）
    func follow() {
        guard phase != .done else { return }
        guard let t = findTargetWindow(pid: pid) else {
            if overlay.isVisible { overlay.orderOut(nil) }
            sysAnim = true; stableSince = Date()   // 再出现时多半是从 Dock 还原的动画，等停稳再露面
            if NSRunningApplication(processIdentifier: pid) == nil { finish(fast: true) }
            return
        }
        // 位置大小变了、鼠标却没按着 = 系统在做动画（最小化、还原、缩放、分屏）。
        // 最小化的神灯效果会把窗口拧成漏斗形，矩形视频怎么跟都对不上，干脆先藏起来；
        // 用户自己拖动、拉伸窗口时鼠标是按着的，照常跟随
        let mouseDown = NSEvent.pressedMouseButtons & 1 != 0
        if t.cocoaFrame != lastFrame {
            if !mouseDown && !sysAnim && overlay.isVisible { log("窗口在做系统动画，浮层先藏起来"); sysAnim = true }
            if sysAnim { stableSince = Date(); lastFrame = t.cocoaFrame }
        }
        if sysAnim {
            if overlay.isVisible { overlay.orderOut(nil) }
            if Date().timeIntervalSince(stableSince) < 0.18 { return }   // 停稳 0.18 秒再回来
            sysAnim = false
            lastFrame = .zero   // 让 place 一定按最新位置重设一次
            log("窗口停稳，浮层回来")
        }
        place(t)
        if overlay.isVisible && !overlay.isOnActiveSpace { overlay.orderOut(nil) }   // 目标窗口被挪到别的桌面：重新显示一次，浮层才会跟过去
        // ChatGPT 窗口没被别的 App 压着（不管 ChatGPT 在不在前台）：浮层放到浮动层级，点 ChatGPT 时它把自己窗口提上来也盖不过浮层
        //   （以前只在 ChatGPT 在前台时才升，别的 App 最小化后再点 ChatGPT，ChatGPT 会先盖过浮层一两帧，看着就是闪黑）
        // 被别的 App 压着：降回普通层级，紧贴在 ChatGPT 窗口上方，不会盖住别的 App（这种情况点 ChatGPT 仍可能轻微闪一下：ChatGPT 提窗口比外部程序快，抢不过）
        let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
        // 别的 App 刚到前台的 0.3 秒内先不升（它的窗口可能正要盖上来，窗口列表还没反映）；ChatGPT 自己在前台不受限
        let otherJustActivated = frontPID != pid && Date().timeIntervalSince(lastOtherActivation) < 0.3
        let level: NSWindow.Level = !t.coveredByOtherApp && !otherJustActivated ? .floating : .normal
        // 先把层级定好再显示，直接排到最终位置，不经过「先到最前面、再退回 ChatGPT 上方」的中间状态
        if overlay.level != level {
            for w in [overlay, subWin, skipWin] { w.level = level }
        }
        let wasVisible = overlay.isVisible
        if level == .normal { overlay.order(.above, relativeTo: t.number) }
        else if !wasVisible { overlay.orderFront(nil) }
        if t.number != lastTarget { lastTarget = t.number; log("跟随窗口 \(t.number)") }
    }

    /// 点「跳过」：跳过开屏。开着循环背景就直接跳到循环段并透出界面，否则整个关掉
    func skipIntro() {
        guard phase == .intro else { return }
        log("点了跳过开屏")
        guard config.loopBackground else { finish(fast: true); return }
        hideSubtitles()
        beginWallpaper()
    }

    func beginWallpaper() {
        guard phase != .ending, phase != .done, looper == nil else { return }
        if phase == .intro { reveal(quick: true) }
        guard phase == .revealed else { return }
        player.pause()
        let queue = AVQueuePlayer()
        queue.isMuted = true
        queue.volume = 0
        loopQueue = queue
        looper = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(url: loopURL))
        inLoopAudio = true
        playerView.playerLayer.player = queue
        queue.play()
    }

    func currentFrameImage() -> CGImage? {
        let t = item.currentTime()
        guard let pb = videoOut.copyPixelBuffer(forItemTime: t, itemTimeForDisplay: nil) else { return nil }
        let ci = CIImage(cvPixelBuffer: pb)
        return CIContext(options: nil).createCGImage(ci, from: ci.extent)
    }

    // 字幕：按播放时间算透明度，入场、出场按 subtitleFadeSeconds 渐显渐隐（默认 0.5 秒）
    func updateSubtitle(at t: Double) {
        guard phase == .intro || phase == .revealed, config.showSubtitles else { return }
        let fade = config.subtitleFadeSeconds
        guard let i = config.subtitles.firstIndex(where: { t >= $0.start && t <= $0.end }) else {
            if currentSub >= 0 && subView.label.alphaValue > 0 { log(String(format: "字幕 %d 消失，视频时间 %.3fs", currentSub + 1, t)) }
            subView.label.alphaValue = 0; return
        }
        let sub = config.subtitles[i]
        if i != currentSub { currentSub = i; subView.widthRatio = config.subtitleWidthRatio; subView.setText(sub.text); log(String(format: "字幕 %d 出现，视频时间 %.3fs", i + 1, t)) }
        let a = min(1, (t - sub.start) / fade, (sub.end - t) / fade)
        subView.label.alphaValue = CGFloat(max(0, a))
    }

    func hideSubtitles() {
        if let o = subObserver { player.removeTimeObserver(o); subObserver = nil }
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.4
            subView.label.animator().alphaValue = 0
        }
    }

    func reveal(quick: Bool = false) {
        guard phase == .intro else { return }
        phase = .revealed
        overlay.ignoresMouseEvents = true   // 透出后点击直接落到 ChatGPT 上
        playerView.layer?.backgroundColor = NSColor.clear.cgColor   // 万一视频层某帧没画出来，露出的是 ChatGPT 而不是黑块
        overlay.removeChildWindow(skipWin); skipWin.orderOut(nil)   // 进入循环背景后不再显示「跳过」
        if !config.loopBackground {
            log("进入循环帧，循环背景已关，淡出")
            finish(fast: false); return
        }
        log("进入循环帧，透出界面")
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = quick ? 0.9 : config.fadeDurationSeconds
            overlay.animator().alphaValue = config.residualAlpha
        }
        // 开屏音效（冲击声、闪光）照常放完，等进入循环文件再换音量
    }

    /// 菜单里拖滑块时实时生效
    func apply(_ c: Config) {
        config = c
        guard phase != .ending && phase != .done else { return }
        if phase == .revealed { overlay.alphaValue = c.residualAlpha }
        rampTimer?.invalidate()
        player.volume = inLoopAudio ? 0 : Float(c.introVolume)
    }

    func rampVolume(to target: Float, over seconds: Double, then: (() -> Void)? = nil) {
        rampTimer?.invalidate()
        let start = player.volume, t0 = Date()
        rampTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            let k = min(1, Date().timeIntervalSince(t0) / max(seconds, 0.01))
            self.player.volume = start + (target - start) * Float(k)
            if k >= 1 { timer.invalidate(); then?() }
        }
    }

    func finish(fast: Bool) {
        guard phase != .ending && phase != .done else { return }
        phase = .ending
        overlay.ignoresMouseEvents = true
        let d = fast ? 0.4 : 1.2
        log(fast ? "关闭（跳过）" : "淡出")
        skipWin.orderOut(nil)
        hideSubtitles()
        rampVolume(to: 0, over: d)
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = d
            overlay.animator().alphaValue = 0
        }, completionHandler: { [weak self] in self?.teardown() })
    }

    func teardown() {
        guard phase != .done else { return }
        phase = .done
        tick?.invalidate(); rampTimer?.invalidate()
        if let o = timeObserver { player.removeTimeObserver(o) }
        if let o = volObserver { player.removeTimeObserver(o) }
        if let o = subObserver { player.removeTimeObserver(o) }
        if let o = endObserver { NotificationCenter.default.removeObserver(o) }
        if let o = activateObs { NSWorkspace.shared.notificationCenter.removeObserver(o) }
        looper?.disableLooping(); loopQueue?.pause(); loopQueue?.removeAllItems()
        playerView.playerLayer.player=nil; looper=nil; loopQueue=nil
        player.pause(); player.replaceCurrentItem(with: nil)
        overlay.removeChildWindow(skipWin); overlay.removeChildWindow(subWin)
        skipWin.orderOut(nil); subWin.orderOut(nil); overlay.orderOut(nil)
        log("播放结束")
        onDone()
    }
}

// MARK: - 菜单里的滑块

final class MenuSlider: NSSlider {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {
        // A menu owns the tracking run loop. Consume this drag through mouse-up.
        guard let window, isEnabled else { return }
        func scrub(_ e:NSEvent) {
            let x=convert(e.locationInWindow,from:nil).x
            let fraction=max(0,min(1,(x-7)/max(1,bounds.width-14)))
            doubleValue=minValue+fraction*(maxValue-minValue)
            sendAction(action,to:target)
        }
        scrub(event)
        while let next=window.nextEvent(matching:[.leftMouseDragged,.leftMouseUp],until:.distantFuture,inMode:.eventTracking,dequeue:true) {
            scrub(next); if next.type == .leftMouseUp { break }
        }
    }
}

final class SliderRow: NSView {
    let slider: NSSlider
    let valueLabel = NSTextField(labelWithString: "")
    var onChange: ((Double) -> Void)?

    init(title: String, value: Double, max: Double) {
        slider = MenuSlider(value: value, minValue: 0, maxValue: max, target: nil, action: nil)
        super.init(frame: NSRect(x: 0, y: 0, width: 260, height: 46))
        let t = NSTextField(labelWithString: title)
        t.font = .menuFont(ofSize: 13)
        t.frame = NSRect(x: 20, y: 24, width: 170, height: 17)
        valueLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        valueLabel.textColor = .secondaryLabelColor
        valueLabel.alignment = .right
        valueLabel.frame = NSRect(x: 190, y: 24, width: 50, height: 17)
        slider.frame = NSRect(x: 18, y: 4, width: 224, height: 20)
        slider.isContinuous = true
        slider.target = self; slider.action = #selector(changed)
        addSubview(t); addSubview(valueLabel); addSubview(slider)
        refreshLabel()
    }
    required init?(coder: NSCoder) { fatalError() }
    func refreshLabel() { valueLabel.stringValue = "\(Int((slider.doubleValue * 100).rounded()))%" }
    @objc func changed() { refreshLabel(); onChange?(slider.doubleValue) }
}

// MARK: - 设置窗口（菜单栏图标被系统藏起来时也能调）

final class SettingsWindow: NSWindowController {
    let intro = NSButton(checkboxWithTitle: "打开 ChatGPT 时播放开屏动画", target: nil, action: nil)
    let automatic = NSButton(checkboxWithTitle: "从原生 GPT 图标启用完整插件", target: nil, action: nil)
    let login = NSButton(checkboxWithTitle: "登录后在后台运行", target: nil, action: nil)
    let tip = NSTextField(wrappingLabelWithString: "")
    var rows: [SliderRow] = []
    weak var app: AppDelegate?

    init(app: AppDelegate) {
        self.app = app
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 460),
                         styleMask: [.titled, .closable], backing: .buffered, defer: false)
        w.title = "Codex Background"
        w.isReleasedWhenClosed = false
        super.init(window: w)
        intro.target = self; intro.action = #selector(toggled)
        automatic.target = self; automatic.action = #selector(automaticToggled)
        login.target = self; login.action = #selector(loginToggled)
        let c = app.config
        let r2 = SliderRow(title: "开屏音量", value: c.introVolume, max: 1)
        r2.onChange = { [weak app] v in app?.update { $0.introVolume = v } }
        let wallpaper = SliderRow(title: "壁纸透明度", value: c.residualAlpha, max: 1)
        wallpaper.onChange = { [weak app] value in app?.update { $0.residualAlpha = value } }
        rows = [r2, wallpaper]
        let b1 = NSButton(title: "播放一次开屏动画", target: app, action: #selector(AppDelegate.previewIntro))
        let b3 = NSButton(title: "关掉动画 / 背景", target: app, action: #selector(AppDelegate.stopShow))
        let library = NSButton(title: "素材库…", target: app, action: #selector(AppDelegate.openMediaLibrary))
        let quit = NSButton(title: "退出后台", target: app, action: #selector(AppDelegate.quitHelper))
        tip.font = .systemFont(ofSize: 12)
        tip.textColor = .secondaryLabelColor
        for row in rows {
            row.widthAnchor.constraint(equalToConstant: 260).isActive = true
            row.heightAnchor.constraint(equalToConstant: 46).isActive = true
        }
        let stack = NSStackView(views: [automatic, login, tip, intro] + rows + [library, b1, b3, quit])
        stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 10
        stack.edgeInsets = NSEdgeInsets(top: 18, left: 20, bottom: 18, right: 20)
        stack.setCustomSpacing(16, after: intro); stack.setCustomSpacing(16, after: r2)
        tip.preferredMaxLayoutWidth = 310
        w.contentView = stack
        refresh()
    }
    required init?(coder: NSCoder) { fatalError() }

    func refresh() {
        guard let app else { return }
        let c = app.config
        automatic.state = app.automaticLaunch ? .on : .off
        login.state = app.loginStatus == .enabled || app.loginStatus == .requiresApproval ? .on : .off
        if app.oldHelperRunning {
            tip.stringValue = "请先退出旧版后台，再完全退出 GPT 并从原生图标打开。"
        } else if app.loginStatus == .requiresApproval {
            tip.stringValue = "请在系统设置的「登录项与扩展」允许后台运行。"
        } else {
            tip.stringValue = "启用后完全退出 GPT，再点原生图标。进入 GPT 后按 Control–Option–B 打开插件设置。"
        }
        intro.state = c.playIntro ? .on : .off
        rows[0].slider.doubleValue = c.introVolume
        rows[1].slider.doubleValue = c.residualAlpha
        rows.forEach { $0.refreshLabel() }
    }
    @objc func automaticToggled() { app?.setAutomaticLaunch(automatic.state == .on) }
    @objc func loginToggled() { app?.setLaunchAtLogin(login.state == .on) }

    @objc func toggled() {
        app?.update { $0.playIntro = intro.state == .on }
        app?.refreshSettings()
    }
}

// MARK: - App

// Loopback channel for appearance preferences and the authenticated opening-animation library.
final class DisplayPreferences {
    let token = UUID().uuidString
    private var listener: NWListener?
    private var clients = [ObjectIdentifier:NWConnection]()
    var onIntroRequest: ((IntroRequest, NWConnection) -> Void)?
    var onIntroUploadBytes: ((Data, NWConnection) -> Void)?
    var onDisconnect: ((ObjectIdentifier) -> Void)?
    var port: UInt16? { listener?.port?.rawValue }
    var alpha = defaultWallpaperOpacity
    var preset = defaultMediaPreset
    var revision = 0
    var libraryRequest = ""
    func start() {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        let ws = NWProtocolWebSocket.Options(); ws.autoReplyPing = true
        ws.maximumMessageSize = 65536
        params.defaultProtocolStack.applicationProtocols.insert(ws,at:0)
        guard let l = try? NWListener(using:params) else {return}; listener = l
        l.newConnectionHandler = { [weak self] c in
            guard let self else { c.cancel(); return }; let id=ObjectIdentifier(c)
            c.stateUpdateHandler = { [weak self] state in
                switch state {
                case .failed, .cancelled:
                    self?.clients.removeValue(forKey: id)
                    self?.onDisconnect?(id)
                default: break
                }
            }
            c.start(queue:.main)
            DispatchQueue.main.asyncAfter(deadline:.now()+3) { [weak self,weak c] in if self?.clients[id] == nil { c?.cancel() } }
            c.receiveMessage { data,_,_,_ in
                guard data == Data(self.token.utf8) else { c.cancel();return }
                self.clients[id] = c; self.sendPreferences(to: c)
                self.receiveIntroRequest(from: c)
            }
        }; l.start(queue:.main)
    }
    struct IntroRequest: Decodable {
        enum Action: String, Decodable {
            case listIntros, selectIntro, importIntros, trashIntro
            case beginIntroUpload, finishIntroUpload, cancelIntroUpload
        }
        let action: Action
        let key: String?
        let name: String?
        let size: Int?
    }

    private func receiveIntroRequest(from connection: NWConnection) {
        connection.receiveMessage { [weak self, weak connection] data, context, _, error in
            guard let self, let connection, self.clients[ObjectIdentifier(connection)] != nil else { return }
            let frame = context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata
            guard error == nil, let data else { connection.cancel(); return }
            if frame?.opcode == .binary, data.count <= 60 * 1024 {
                self.onIntroUploadBytes?(data, connection)
            } else if frame?.opcode == .text, data.count <= 2048,
                      let request = try? JSONDecoder().decode(IntroRequest.self, from: data) {
                self.onIntroRequest?(request, connection)
            } else {
                connection.cancel()
                return
            }
            self.receiveIntroRequest(from: connection)
        }
    }

    func send(_ object: [String: Any], to connection: NWConnection) {
        guard clients[ObjectIdentifier(connection)] != nil,
              let data = try? JSONSerialization.data(withJSONObject: object) else { return }
        let context = NWConnection.ContentContext(identifier: "appearance", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
        connection.send(content: data, contentContext: context, isComplete: true, completion: .contentProcessed { error in
            if error != nil { connection.cancel() }
        })
    }

    func publish() { for connection in clients.values { sendPreferences(to: connection) } }

    private func sendPreferences(to connection: NWConnection) {
        send(["alpha": alpha, "preset": preset, "revision": revision, "libraryRequest": libraryRequest], to: connection)
    }
}

// One-shot menu playback has its own player and leaves the workspace background alive.
final class IntroReplay: NSObject {
    private let window: NSWindow
    private let view: PlayerView
    private let player: AVPlayer
    private let item: AVPlayerItem
    private var timer: Timer?
    private let created = Date()
    private var firstFrame = false
    private var closed = false
    private let targetPID: pid_t
    private let finished: () -> Void

    init(url: URL, target: TargetWindow, pid: pid_t, volume: Double, finished: @escaping () -> Void) {
        self.finished = finished
        targetPID = pid
        item = AVPlayerItem(url: url)
        player = AVPlayer(playerItem: item)
        window = makeBorderlessWindow(target.cocoaFrame)
        view = PlayerView(frame: NSRect(origin: .zero, size: target.cocoaFrame.size))
        super.init()
        window.contentView = view
        window.ignoresMouseEvents = true
        window.alphaValue = 0
        view.playerLayer.player = player
        let skip = NSButton(title: "跳过动画", target: self, action: #selector(close))
        skip.sizeToFit(); skip.frame.origin = NSPoint(x: view.bounds.maxX - skip.frame.width - 20, y: 18)
        skip.autoresizingMask = [.minXMargin,.maxYMargin]; view.addSubview(skip)
        NotificationCenter.default.addObserver(self, selector: #selector(close), name: .AVPlayerItemDidPlayToEndTime, object: item)
        NotificationCenter.default.addObserver(self, selector: #selector(close), name: .AVPlayerItemFailedToPlayToEndTime, object: item)
        window.order(.above, relativeTo: target.number)
        player.volume = Float(volume); player.isMuted = volume == 0; player.play()
        let tick = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in self?.refresh() }
        timer = tick; RunLoop.main.add(tick, forMode: .common)
    }
    private func refresh() {
        guard let target = findTargetWindow(pid: targetPID), item.status != .failed else { close(); return }
        if !firstFrame {
            guard view.playerLayer.isReadyForDisplay && player.currentTime().seconds > 0 else {
                if Date().timeIntervalSince(created) > 5 { log("菜单重播等待首帧超时"); close() }; return
            }
            firstFrame = true; log("菜单重播首帧已显示")
        }
        window.setFrame(target.cocoaFrame, display: false)
        window.alphaValue = target.coveredByOtherApp ? 0 : 1
        window.ignoresMouseEvents = target.coveredByOtherApp
        if !target.coveredByOtherApp { window.order(.above, relativeTo: target.number) }
    }
    @objc func close() {
        guard !closed else { return }; closed = true
        timer?.invalidate(); NotificationCenter.default.removeObserver(self)
        player.pause(); view.playerLayer.player = nil; window.orderOut(nil); finished()
    }
}

private func introCover(at url: URL) -> CGImage? {
    let asset = AVURLAsset(url: url)
    let duration = asset.duration.seconds
    let seconds = duration.isFinite ? max(0, min(3, duration * 0.2)) : 0
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 224, height: 126)
    return try? generator.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil)
}

struct IntroAsset {
    let key: String
    let title: String
    let url: URL
    let isBuiltIn: Bool
}

final class IntroTable: NSTableView {
    var contextMenuForRow: ((Int) -> NSMenu?)?

    override func menu(for event: NSEvent) -> NSMenu? {
        let clicked = row(at: convert(event.locationInWindow, from: nil))
        guard clicked >= 0 else { return nil }
        return contextMenuForRow?(clicked)
    }
}

final class MediaLibraryWindow: NSWindowController, NSTableViewDataSource, NSTableViewDelegate {
    private weak var app: AppDelegate?
    private let table = IntroTable()
    private var assets: [IntroAsset] = []
    private var refreshing = false
    private let thumbnails = NSCache<NSURL, NSImage>()
    private let thumbnailQueue = DispatchQueue(label: "local.surunlang.codex-background.thumbnails", qos: .userInitiated)

    init(app: AppDelegate) {
        self.app = app
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 536, height: 390),
                              styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = "Codex Background · 素材库"
        window.minSize = NSSize(width: 450, height: 320)
        window.isReleasedWhenClosed = false
        super.init(window: window)

        let title = NSTextField(labelWithString: "开场动画")
        title.font = .systemFont(ofSize: 17, weight: .semibold)
        let hint = NSTextField(labelWithString: "选择视频作为下次开场。右键可将导入的视频移到废纸篓。")
        hint.textColor = .secondaryLabelColor
        let add = NSButton(title: "导入视频…", target: self, action: #selector(importVideo))
        let preview = NSButton(title: "在 GPT 中播放一次", target: app, action: #selector(AppDelegate.previewIntro))
        let backgrounds = NSButton(title: "GPT 壁纸与音乐…", target: app, action: #selector(AppDelegate.openBackgroundLibrary))

        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("intro"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.columnAutoresizingStyle = .uniformColumnAutoresizingStyle
        table.headerView = nil
        table.rowHeight = 79
        table.usesAlternatingRowBackgroundColors = true
        table.allowsEmptySelection = false
        thumbnails.countLimit = 96
        table.dataSource = self
        table.delegate = self
        table.setAccessibilityLabel("开场动画视频")
        table.contextMenuForRow = { [weak self] index in self?.contextMenu(for: index) }

        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        scroll.documentView = table
        let buttons = NSStackView(views: [add, preview, backgrounds])
        let root = NSStackView(views: [title, hint, scroll, buttons])
        root.orientation = .vertical
        root.alignment = .leading
        root.spacing = 9
        root.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        scroll.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -32).isActive = true
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 130).isActive = true
        window.contentView = root
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func refresh() {
        guard let app else { return }
        refreshing = true
        defer { refreshing = false }
        assets = app.introAssets
        table.reloadData()
        if let index = assets.firstIndex(where: { $0.key == app.selected("intro") }) {
            table.selectRowIndexes(IndexSet(integer: index), byExtendingSelection: false)
            table.scrollRowToVisible(index)
        }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { assets.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let asset = assets[row]
        let cover = NSImageView()
        cover.image = NSImage(systemSymbolName: "film", accessibilityDescription: "视频封面")
        cover.imageScaling = .scaleProportionallyUpOrDown
        cover.wantsLayer = true
        cover.layer?.cornerRadius = 5
        cover.layer?.backgroundColor = NSColor.black.cgColor
        cover.layer?.masksToBounds = true
        cover.widthAnchor.constraint(equalToConstant: 112).isActive = true
        cover.heightAnchor.constraint(equalToConstant: 63).isActive = true

        let name = NSTextField(labelWithString: asset.title)
        name.font = .systemFont(ofSize: 13, weight: .medium)
        name.lineBreakMode = .byTruncatingMiddle
        name.toolTip = asset.title
        let source = NSTextField(labelWithString: asset.isBuiltIn ? "内置" : "已导入")
        source.textColor = .secondaryLabelColor
        let labels = NSStackView(views: [name, source])
        labels.orientation = .vertical
        labels.alignment = .leading
        labels.spacing = 3

        let rowView = NSStackView(views: [cover, labels])
        rowView.alignment = .centerY
        rowView.spacing = 12
        rowView.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        loadThumbnail(for: asset.url, into: cover)
        return rowView
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        guard !refreshing, assets.indices.contains(table.selectedRow) else { return }
        app?.selectIntro(assets[table.selectedRow].key)
    }

    private func loadThumbnail(for url: URL, into cover: NSImageView) {
        if let image = thumbnails.object(forKey: url as NSURL) {
            cover.image = image
            return
        }
        thumbnailQueue.async { [weak self, weak cover] in
            guard let frame = introCover(at: url) else { return }
            DispatchQueue.main.async { [weak self, weak cover] in
                let image = NSImage(cgImage: frame, size: .zero)
                self?.thumbnails.setObject(image, forKey: url as NSURL)
                cover?.image = image
            }
        }
    }

    private func contextMenu(for row: Int) -> NSMenu? {
        guard assets.indices.contains(row), !assets[row].isBuiltIn else { return nil }
        let menu = NSMenu()
        let delete = NSMenuItem(title: "移到废纸篓", action: #selector(deleteVideo(_:)), keyEquivalent: "")
        delete.target = self
        delete.representedObject = assets[row].key
        menu.addItem(delete)
        return menu
    }

    @objc private func importVideo() {
        app?.importIntros { [weak self] message in
            self?.refresh()
            guard let message, let window = self?.window else { return }
            let alert = NSAlert()
            alert.messageText = message
            alert.beginSheetModal(for: window)
        }
    }

    @objc private func deleteVideo(_ sender: NSMenuItem) {
        guard let key = sender.representedObject as? String else { return }
        app?.deleteIntro(key)
        refresh()
    }
}

func trashImportedVideo(_ key: String, in directory: URL) throws {
    guard key == URL(fileURLWithPath: key).lastPathComponent,
          !["baili", defaultMediaPreset, swordMediaPreset].contains(key),
          videoExtensions.contains(URL(fileURLWithPath:key).pathExtension.lowercased()) else {
        throw NSError(domain: "BailiMedia", code: 1, userInfo: [NSLocalizedDescriptionKey: "不能删除内置素材或无效路径"])
    }
    let url = directory.appendingPathComponent(key)
    let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true else {
        throw NSError(domain: "BailiMedia", code: 2, userInfo: [NSLocalizedDescriptionKey: "只能删除导入的视频文件"])
    }
    try FileManager.default.trashItem(at: url, resultingItemURL: nil)
}

private final class IntroUpload {
    let file: URL
    let handle: FileHandle
    let expected: Int
    var written = 0

    init(file: URL, expected: Int) throws {
        self.file = file
        self.expected = expected
        try Data().write(to: file, options: .withoutOverwriting)
        do { handle = try FileHandle(forWritingTo: file) }
        catch {
            try? FileManager.default.removeItem(at: file)
            throw error
        }
    }

    deinit {
        try? handle.close()
        try? FileManager.default.removeItem(at: file)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    var config = Config.load()
    var show: Show?
    var waiting: Timer?
    var settings: SettingsWindow?
    var cache: TimelineCache?
    /// 只拼这次要放的那一条（开屏+循环 或 只循环），另一条用到时再现场拼短的
    func ensureCache(withIntro: Bool) -> TimelineCache {
        if let c = cache { return c }
        let args = CommandLine.arguments   // 测试用：--repeats N 缩短时间线
        let reps = args.firstIndex(of: "--repeats").flatMap { i in i + 1 < args.count ? Int(args[i + 1]) : nil } ?? 5000
        let c = TimelineCache(introURL: introURL, loopURL: loopURL, repeats: reps, variants: [withIntro])
        cache = c; log("开始在后台准备视频")
        return c
    }
    var targetRunning: Bool { !NSRunningApplication.runningApplications(withBundleIdentifier: targetBundleID).isEmpty }
    /// 没在播（播完、跳过关掉、或目标应用已关）→ 放掉视频时间线，不占内存
    func releaseIfIdle() {
        guard show == nil, waiting == nil || waiting?.isValid == false, cache != nil else { return }
        cache = nil; log("没在播放，释放视频")
        // 拼时间线用掉的几百 MB 释放后，分配器默认先攒着；1 秒后（播放器收尾完）主动还给系统
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { malloc_zone_pressure_relief(nil, 0) }
    }
    let previewOnly = CommandLine.arguments.contains("--preview")
    let loopOnlyPreview = CommandLine.arguments.contains("--loop-only")

    private var statusItem: NSStatusItem?
    private var mediaLibrary: MediaLibraryWindow?
    private let introCoverQueue = DispatchQueue(label: "local.surunlang.codex-background.intro-covers", qos: .userInitiated)
    private let introCoverCache = NSCache<NSURL, NSData>()
    private var introLibraryRequests: [ObjectIdentifier: UUID] = [:]
    private var introUploads: [ObjectIdentifier: IntroUpload] = [:]
    private var introImportPanel: NSOpenPanel?
    private var introImportCompletions: [(String?) -> Void] = []
    private var introImportClients = Set<ObjectIdentifier>()
    let displayPrefs = DisplayPreferences()
    var pendingSave: DispatchWorkItem?
    var handoffID = UUID().uuidString
    var fullLaunch = false
    let officialURL = URL(fileURLWithPath: "/Applications/ChatGPT.app", isDirectory: true)
    private var checkingPID: pid_t?
    private var restartingPID: pid_t?
    private var pluginLaunch: Process?
    private var launchedPluginPID: pid_t?
    private var openingFallback = false
    private var lockFD: Int32 = -1
    private let autoKey = "launchCompletePluginFromOfficialIcon"

    var automaticLaunch: Bool { UserDefaults.standard.bool(forKey: autoKey) }
    var oldHelperRunning: Bool {
        ["local.surunlang.codex-plugin-preview", "local.surunlang.baili-codex-glow", "local.surunlang.baili-codex-background",
         "io.github.celestewynne0506-pixel.gpt-boot-animation"].contains {
            !NSRunningApplication.runningApplications(withBundleIdentifier: $0).isEmpty
        }
    }

    var loginStatus: SMAppService.Status { SMAppService.mainApp.status }
    private let introFolder = Config.dir.appendingPathComponent("Media/intro", isDirectory: true)

    var introAssets: [IntroAsset] {
        let bundled = [
            IntroAsset(key: defaultMediaPreset, title: "淡紫龙娘", url: mediaURL("intro", preset: defaultMediaPreset), isBuiltIn: true),
            IntroAsset(key: swordMediaPreset, title: "淡紫龙娘 · 拔剑", url: mediaURL("intro", preset: swordMediaPreset), isBuiltIn: true),
            IntroAsset(key: "baili", title: "白璃 · 原版", url: mediaURL("intro", preset: "baili"), isBuiltIn: true),
        ]
        let local = (try? FileManager.default.contentsOfDirectory(
            at: introFolder, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], options: [.skipsHiddenFiles]
        )) ?? []
        let imported = local.compactMap { url -> IntroAsset? in
            let key = url.lastPathComponent
            guard videoExtensions.contains(url.pathExtension.lowercased()),
                  let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  values.isRegularFile == true, values.isSymbolicLink != true else { return nil }
            let title = UUID(uuidString: String(key.prefix(36))) == nil ? key : String(key.dropFirst(37))
            return IntroAsset(key: key, title: title, url: url, isBuiltIn: false)
        }
        return bundled + imported.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }

    func selected(_ role: String) -> String {
        let choice = UserDefaults.standard.string(forKey: "preset." + role) ?? defaultMediaPreset
        if choice == "baili" || choice == defaultMediaPreset || choice == swordMediaPreset { return choice }
        if role == "intro", introAssets.contains(where: { $0.key == choice }) { return choice }
        return defaultMediaPreset
    }

    private func mediaURL(_ role: String, preset: String) -> URL {
        let resources = Bundle.main.resourceURL!
        if preset == defaultMediaPreset { return resources.appendingPathComponent("wynneceles/" + role + ".mp4") }
        if preset == swordMediaPreset { return resources.appendingPathComponent("wynneceles/" + role + "_sword.mp4") }
        if preset != "baili", role == "intro" { return introFolder.appendingPathComponent(preset) }
        return resources.appendingPathComponent(role == "intro" ? "runtime/startup.mp4" : "runtime/wallpaper.mp4")
    }

    var introURL: URL { mediaURL("intro", preset: selected("intro")) }
    var loopURL: URL { mediaURL("loop", preset: selected("loop")) }

    func selectIntro(_ key: String) {
        guard introAssets.contains(where: { $0.key == key }) else { return }
        UserDefaults.standard.set(key, forKey: "preset.intro")
        cache = nil
    }

    func deleteIntro(_ key: String) {
        let wasSelected = selected("intro") == key
        do {
            try trashImportedVideo(key, in: introFolder)
            if wasSelected { selectIntro(defaultMediaPreset) }
            log("已将导入的开场动画移到废纸篓：\(key)")
        } catch { NSAlert(error: error).runModal() }
    }

    func importIntros(completion: ((String?) -> Void)? = nil) {
        if let completion { introImportCompletions.append(completion) }
        if let panel = introImportPanel {
            NSApp.activate(ignoringOtherApps: true)
            panel.makeKeyAndOrderFront(nil)
            return
        }

        let panel = NSOpenPanel()
        panel.title = "导入开场动画"
        panel.prompt = "导入"
        panel.message = "选中视频后，点击右下角的「导入」。"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.level = .modalPanel
        panel.allowedContentTypes = [.quickTimeMovie, .mpeg4Movie] + [UTType(filenameExtension: "m4v")].compactMap { $0 }
        panel.allowsMultipleSelection = true
        introImportPanel = panel

        NSApp.activate(ignoringOtherApps: true)
        DispatchQueue.main.async { [weak self] in
            panel.begin { [weak self] response in
                guard let self else { return }
                guard response == .OK else {
                    log("已取消选择开场视频")
                    self.completeIntroImport(nil)
                    return
                }
                let urls = panel.urls
                log("文件选择已确认，收到 \(urls.count) 个开场视频")
                self.completeIntroImport(self.copyIntroVideos(urls))
            }
            panel.makeKeyAndOrderFront(nil)
            log("已打开独立的开场动画导入窗口")
        }
    }

    private func copyIntroVideos(_ urls: [URL]) -> String {
        guard !urls.isEmpty else { return "没有选中文件。请选择视频后点击「导入」。" }
        var imported = 0
        var failed = 0
        do {
            try FileManager.default.createDirectory(at: introFolder, withIntermediateDirectories: true)
        } catch {
            return "无法创建开场动画素材目录。"
        }
        for file in urls {
            let asset = AVURLAsset(url: file)
            guard asset.isPlayable, !asset.tracks(withMediaType: .video).isEmpty else {
                failed += 1
                continue
            }
            let key = UUID().uuidString + "-" + file.lastPathComponent
            do {
                try FileManager.default.copyItem(at: file, to: introFolder.appendingPathComponent(key))
                selectIntro(key)
                imported += 1
            } catch {
                failed += 1
            }
        }
        log("导入开场动画完成，成功 \(imported)，失败 \(failed)")
        if imported == 0 { return "导入失败，所选视频无法播放或复制。" }
        let result = "已导入 \(imported) 个视频，最后一个已设为下次开场。"
        if failed > 0 { return result + "另有 \(failed) 个视频无法读取或复制。" }
        return result
    }

    private func completeIntroImport(_ message: String?) {
        introImportPanel = nil
        let completions = introImportCompletions
        introImportCompletions.removeAll()
        introImportClients.removeAll()
        mediaLibrary?.refresh()
        completions.forEach { $0(message) }
    }

    private func uploadResult(_ message: String, success: Bool = false, to connection: NWConnection) {
        displayPrefs.send(["type": "introUploadResult", "message": message, "success": success], to: connection)
    }

    private func beginIntroUpload(_ request: DisplayPreferences.IntroRequest, from connection: NWConnection) {
        let id = ObjectIdentifier(connection)
        guard introUploads[id] == nil, introUploads.count < 4,
              let size = request.size, size > 0, size <= 512 * 1024 * 1024,
              let name = request.name, !name.isEmpty, name.utf8.count <= 215,
              !name.contains("/"), !name.contains("\0"),
              videoExtensions.contains(URL(fileURLWithPath: name).pathExtension.lowercased()) else {
            uploadResult("请选择不超过 512 MB 的 MP4、MOV 或 M4V 视频。", to: connection)
            return
        }
        do {
            let directory = introFolder.appendingPathComponent(".incoming", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = directory.appendingPathComponent(UUID().uuidString + "-" + name)
            introUploads[id] = try IntroUpload(file: file, expected: size)
            displayPrefs.send(["type": "introUploadReady"], to: connection)
        } catch {
            uploadResult("无法创建导入文件。请检查可用磁盘空间。", to: connection)
        }
    }

    private func receiveIntroUploadBytes(_ bytes: Data, from connection: NWConnection) {
        let id = ObjectIdentifier(connection)
        guard let upload = introUploads[id] else { return }
        guard fullLaunch, !bytes.isEmpty, upload.written + bytes.count <= upload.expected else {
            introUploads.removeValue(forKey: id)
            uploadResult("接收的视频大小不正确，请重新导入。", to: connection)
            return
        }
        do {
            try upload.handle.write(contentsOf: bytes)
            upload.written += bytes.count
        } catch {
            introUploads.removeValue(forKey: id)
            uploadResult("无法写入视频。请检查可用磁盘空间。", to: connection)
        }
    }

    private func finishIntroUpload(from connection: NWConnection) {
        guard let upload = introUploads.removeValue(forKey: ObjectIdentifier(connection)),
              upload.written == upload.expected else {
            uploadResult("视频没有完整接收，请重新导入。", to: connection)
            return
        }
        do {
            try upload.handle.close()
            let asset = AVURLAsset(url: upload.file)
            guard asset.isPlayable, !asset.tracks(withMediaType: .video).isEmpty else {
                uploadResult("这个文件不是可播放的视频。", to: connection)
                return
            }
            let key = upload.file.lastPathComponent
            try FileManager.default.moveItem(at: upload.file, to: introFolder.appendingPathComponent(key))
            selectIntro(key)
            mediaLibrary?.refresh()
            sendIntroLibrary(to: connection)
            uploadResult("已导入视频并设为下次开场。", success: true, to: connection)
            log("已从 GPT 素材库导入开场视频")
        } catch {
            uploadResult("无法保存视频。请检查可用磁盘空间。", to: connection)
        }
    }

    private func handleIntroRequest(_ request: DisplayPreferences.IntroRequest, from connection: NWConnection) {
        guard fullLaunch else {
            displayPrefs.send(["type": "introError", "message": "完整插件还未就绪，请稍后重试。"], to: connection)
            return
        }
        switch request.action {
        case .beginIntroUpload:
            beginIntroUpload(request, from: connection)
            return
        case .finishIntroUpload:
            finishIntroUpload(from: connection)
            return
        case .cancelIntroUpload:
            introUploads.removeValue(forKey: ObjectIdentifier(connection))
            return
        case .listIntros:
            sendIntroLibrary(to: connection)
            return
        case .selectIntro:
            guard let key = request.key else { return }
            selectIntro(key)
        case .importIntros:
            displayPrefs.send(["type": "introImportOpened"], to: connection)
            guard introImportClients.insert(ObjectIdentifier(connection)).inserted else {
                importIntros()
                return
            }
            importIntros { [weak self, weak connection] message in
                guard let self, let connection else { return }
                self.sendIntroLibrary(to: connection)
                self.displayPrefs.send(["type": "introImportFinished", "message": message ?? "已取消文件选择，没有导入视频。"], to: connection)
                self.openOfficial()
            }
            return
        case .trashIntro:
            guard let key = request.key,
                  introAssets.contains(where: { $0.key == key && !$0.isBuiltIn }) else { return }
            deleteIntro(key)
        }
        mediaLibrary?.refresh()
        sendIntroLibrary(to: connection)
    }

    private func sendIntroLibrary(to connection: NWConnection) {
        let assets = introAssets
        let id = ObjectIdentifier(connection)
        let requestID = UUID()
        introLibraryRequests[id] = requestID
        displayPrefs.send([
            "type": "introLibrary",
            "selected": selected("intro"),
            "items": assets.map { ["key": $0.key, "name": $0.title, "builtin": $0.isBuiltIn] },
        ], to: connection)
        generateIntroCovers(assets[...], for: connection, requestID: requestID)
    }

    private func generateIntroCovers(_ assets: ArraySlice<IntroAsset>, for connection: NWConnection, requestID: UUID) {
        let id = ObjectIdentifier(connection)
        guard introLibraryRequests[id] == requestID else { return }
        guard let intro = assets.first else {
            introLibraryRequests.removeValue(forKey: id)
            return
        }
        introCoverQueue.async { [weak self, weak connection] in
            guard let self, connection != nil else { return }
            let cacheKey = intro.url as NSURL
            let cover: Data?
            if let cached = self.introCoverCache.object(forKey: cacheKey) {
                cover = cached as Data
            } else {
                cover = introCover(at: intro.url).flatMap {
                    NSBitmapImageRep(cgImage: $0).representation(using: .jpeg, properties: [.compressionFactor: 0.68])
                }
                if let cover { self.introCoverCache.setObject(cover as NSData, forKey: cacheKey, cost: cover.count) }
            }
            DispatchQueue.main.async { [weak self, weak connection] in
                guard let self, let connection, self.introLibraryRequests[id] == requestID else { return }
                if let cover, cover.count < 45_000 {
                    self.displayPrefs.send(["type": "introCover", "key": intro.key, "jpeg": cover.base64EncodedString()], to: connection)
                }
                self.generateIntroCovers(assets.dropFirst(), for: connection, requestID: requestID)
            }
        }
    }

    @objc func openBackgroundLibrary() {
        if fullLaunch && targetRunning {
            displayPrefs.libraryRequest = UUID().uuidString
            displayPrefs.publish()
            openOfficial()
        } else if !targetRunning && automaticLaunch && !oldHelperRunning {
            displayPrefs.libraryRequest = UUID().uuidString
            displayPrefs.publish()
            NSWorkspace.shared.openApplication(at: officialURL, configuration: NSWorkspace.OpenConfiguration()) { _, error in
                if let error { log("无法打开 GPT 素材库：\(error.localizedDescription)") }
            }
        } else {
            let alert = NSAlert()
            alert.messageText = "在完整插件模式下打开壁纸与音乐素材库"
            alert.informativeText = "启用完整插件后，完全退出 GPT，再从原生 GPT 图标打开。"
            alert.runModal()
        }
    }
    func refreshInterface() {
        guard fullLaunch, targetRunning, let port = displayPrefs.port else { return }
        let task = Process()
        let node = ["/usr/local/bin/node", "/opt/homebrew/bin/node"].first { FileManager.default.isExecutableFile(atPath: $0) }
        guard let node else { return }
        task.executableURL = URL(fileURLWithPath: node)
        task.arguments = [Bundle.main.resourceURL!.appendingPathComponent("runtime/refresh-interface.mjs").path]
        var env = ProcessInfo.processInfo.environment
        env["BAILI_NATIVE_INTRO"] = "1"; env["BAILI_NATIVE_PRESET"] = selected("loop")
        env["BAILI_UI_PORT"] = String(port); env["BAILI_UI_KEY"] = displayPrefs.token
        env["BAILI_UI_ALPHA"] = String(config.residualAlpha); task.environment = env
        do { try task.run() } catch { log("刷新素材库界面失败：\(error.localizedDescription)") }
    }
    @objc func openOfficial() {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier:targetBundleID).first,
              let url = app.bundleURL else { return }
        app.unhide()
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.createsNewApplicationInstance = false
        NSWorkspace.shared.openApplication(at:url, configuration:configuration) { _,error in
            if let error { log("重新打开窗口失败 \(error.localizedDescription)") }
            else { log("已向当前 ChatGPT 发送重新打开窗口请求") }
        }
    }
    private func launcher(_ arguments: [String] = []) -> Process {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/zsh")
        task.arguments = [Bundle.main.resourceURL!.appendingPathComponent("legacy-launcher.zsh").path] + arguments
        return task
    }

    private func authorizationStatus(_ arguments: [String]) -> Int32 {
        let task = launcher(arguments)
        do { try task.run(); task.waitUntilExit(); return task.terminationStatus }
        catch { log("检查完整模式授权失败：\(error.localizedDescription)"); return 1 }
    }

    func setAutomaticLaunch(_ enabled: Bool) {
        if enabled {
            let status = authorizationStatus(["--check-consent"])
            if status == 2 {
                let alert = NSAlert()
                alert.messageText = "启用完整插件？"
                alert.informativeText = "下次从原生图标打开时，刚启动的 GPT 会正常退出一次并重新打开。本机会开启调试端口，同机程序可能访问已登录的客户端。完全退出 GPT 后端口关闭。"
                alert.addButton(withTitle: "启用")
                alert.addButton(withTitle: "取消")
                guard alert.runModal() == .alertFirstButtonReturn,
                      authorizationStatus(["--remember-risk", "--accept-local-debug-risk"]) == 0 else {
                    settings?.refresh()
                    return
                }
            } else if status != 0 {
                let alert = NSAlert()
                alert.messageText = "无法启用完整插件"
                alert.informativeText = "请确认已安装 Node.js 22 和 /Applications/ChatGPT.app。"
                alert.runModal()
                settings?.refresh()
                return
            }
        }
        UserDefaults.standard.set(enabled, forKey: autoKey)
        settings?.refresh()
    }

    func setLaunchAtLogin(_ enabled: Bool) {
        do {
            if enabled { try SMAppService.mainApp.register() }
            else { try SMAppService.mainApp.unregister() }
        } catch { NSAlert(error: error).runModal() }
        settings?.refresh()
    }

    private func startFullPlugin() {
        guard !targetRunning, pluginLaunch == nil else { return }
        let task = launcher()
        handoffID = UUID().uuidString
        var environment = ProcessInfo.processInfo.environment
        environment["BAILI_HANDOFF_ID"] = handoffID
        environment["BAILI_NATIVE_INTRO"] = "1"
        environment["BAILI_NATIVE_PRESET"] = selected("loop")
        environment["BAILI_UI_PORT"] = displayPrefs.port.map(String.init) ?? ""
        environment["BAILI_UI_KEY"] = displayPrefs.token
        environment["BAILI_UI_ALPHA"] = String(config.residualAlpha)
        task.environment = environment
        launchedPluginPID = nil
        pluginLaunch = task
        task.terminationHandler = { [weak self] task in
            DispatchQueue.main.async {
                guard let self, self.pluginLaunch === task else { return }
                self.pluginLaunch = nil
                if task.terminationStatus != 0 {
                    log("完整插件未就绪，退出码 \(task.terminationStatus)")
                    if self.launchedPluginPID == nil, !self.targetRunning {
                        self.openOriginalApplication()
                    }
                }
            }
        }
        do { try task.run() }
        catch {
            pluginLaunch = nil
            log("无法启动完整插件：\(error.localizedDescription)")
            openOriginalApplication()
        }
    }

    private func openOriginalApplication() {
        guard !openingFallback, !targetRunning else { return }
        openingFallback = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            self?.openingFallback = false
        }
        NSWorkspace.shared.openApplication(at: officialURL, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            DispatchQueue.main.async {
                if let error {
                    log("无法打开官方应用：\(error.localizedDescription)")
                    self.openingFallback = false
                }
            }
        }
    }

    private func checkColdLaunch(_ app: NSRunningApplication) {
        let pid = app.processIdentifier
        let check = launcher(["--check-native-launch", String(pid)])
        checkingPID = pid
        check.terminationHandler = { [weak self] check in
            DispatchQueue.main.async {
                guard let self, self.checkingPID == pid else { return }
                self.checkingPID = nil
                guard !app.isTerminated else { return }
                guard check.terminationStatus == 0, self.automaticLaunch, !self.oldHelperRunning,
                      let launchedAt = app.launchDate, Date().timeIntervalSince(launchedAt) < 3,
                      NSRunningApplication.runningApplications(withBundleIdentifier: targetBundleID).map(\.processIdentifier) == [pid] else {
                    log("本次保留原生启动，完整插件预检未通过")
                    self.showAnimation(for: app, withIntro: self.config.playIntro)
                    return
                }
                self.restartingPID = pid
                guard app.terminate() else {
                    self.restartingPID = nil
                    self.showAnimation(for: app, withIntro: self.config.playIntro)
                    return
                }
                log("接管原生冷启动 pid=\(pid)，等待正常退出")
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
                    guard let self, self.restartingPID == pid else { return }
                    self.restartingPID = nil
                    if !app.isTerminated { self.showAnimation(for: app, withIntro: self.config.playIntro) }
                }
            }
        }
        do { try check.run() }
        catch {
            checkingPID = nil
            showAnimation(for: app, withIntro: config.playIntro)
        }
    }

    func applicationDidFinishLaunching(_ n: Notification) {
        if let i = CommandLine.arguments.firstIndex(of: "--render-subtitle"), i + 3 < CommandLine.arguments.count {
            // 测试用：离屏把字幕画到一张背景图上（不需要亮屏）：--render-subtitle 背景.png 输出.png 第几句
            let args = CommandLine.arguments
            let bg = NSImage(contentsOfFile: args[i + 1])!
            let size = NSSize(width: 1512, height: 876)
            let root = NSView(frame: NSRect(origin: .zero, size: size))
            let iv = NSImageView(frame: root.bounds); iv.image = bg; iv.imageScaling = .scaleAxesIndependently
            root.addSubview(iv)
            let sv = SubtitleView(frame: root.bounds); sv.widthRatio = config.subtitleWidthRatio; root.addSubview(sv)
            sv.setText(config.subtitles[Int(args[i + 3])! - 1].text); sv.label.alphaValue = 1
            root.layoutSubtreeIfNeeded()
            let rep = root.bitmapImageRepForCachingDisplay(in: root.bounds)!
            root.cacheDisplay(in: root.bounds, to: rep)
            try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[i + 2]))
            exit(0)
        }
        if CommandLine.arguments.contains("--wait-cache") {
            // 测试用：等后台时间线拼好再开始，量出跟点菜单一样的响应速度
            _ = ensureCache(withIntro: !loopOnlyPreview)
            Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] t in
                guard let self, self.cache?.isReady == true else { return }
                t.invalidate()
                if !self.startOnCurrentWindow(withIntro: !self.loopOnlyPreview, exitWhenDone: true) { exit(1) }
            }
            return
        }
        if previewOnly || loopOnlyPreview {
            log(loopOnlyPreview ? "预览模式（只循环背景）" : "预览模式")
            guard startOnCurrentWindow(withIntro: !loopOnlyPreview, exitWhenDone: true) else {
                log("没找到正在运行的 ChatGPT 窗口"); exit(1)
            }
            return
        }
        try? FileManager.default.createDirectory(at: Config.dir, withIntermediateDirectories: true)
        lockFD = open(Config.dir.appendingPathComponent(".lock").path, O_CREAT | O_RDWR, 0o600)
        guard lockFD >= 0 else { NSApp.terminate(nil); return }
        guard flock(lockFD, LOCK_EX | LOCK_NB) == 0 else {
            if !CommandLine.arguments.contains("--resident") {
                DistributedNotificationCenter.default().postNotificationName(
                    showSettingsNote, object: nil, userInfo: nil, deliverImmediately: true)
            }
            NSApp.terminate(nil)
            return
        }
        DistributedNotificationCenter.default().addObserver(forName: showSettingsNote, object: nil, queue: .main) { [weak self] _ in
            self?.openSettings()
        }
        DistributedNotificationCenter.default().addObserver(forName: refreshInterfaceNote, object: nil, queue: .main) { [weak self] _ in
            self?.refreshInterface()
        }
        displayPrefs.alpha = config.residualAlpha
        displayPrefs.preset = selected("loop")
        displayPrefs.onIntroRequest = { [weak self] request, connection in
            self?.handleIntroRequest(request, from: connection)
        }
        displayPrefs.onIntroUploadBytes = { [weak self] bytes, connection in
            self?.receiveIntroUploadBytes(bytes, from: connection)
        }
        displayPrefs.onDisconnect = { [weak self] id in
            self?.introLibraryRequests.removeValue(forKey: id)
            self?.introUploads.removeValue(forKey: id)
        }
        introCoverCache.totalCostLimit = 4 * 1024 * 1024
        displayPrefs.start()
        setupStatusItem()
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(appLaunched(_:)),
            name: NSWorkspace.didLaunchApplicationNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(appTerminated(_:)),
            name: NSWorkspace.didTerminateApplicationNotification, object: nil)
        log("Codex Background开始后台监听")
        let args = CommandLine.arguments
        if args.contains("--settings") || (!args.contains("--resident") && loginStatus != .enabled) {
            openSettings()
        }
    }

    private func setupStatusItem() {
        let name = "CodexBackgroundMenu"
        let positionKey = "NSStatusItem Preferred Position " + name
        if UserDefaults.standard.object(forKey: positionKey) == nil {
            UserDefaults.standard.set(115, forKey: positionKey)
        }
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.autosaveName = name
        item.isVisible = true
        item.button?.image = NSImage(systemSymbolName: "moon.stars.fill", accessibilityDescription: "Codex Background")
            ?? NSImage(systemSymbolName: "moon.fill", accessibilityDescription: "Codex Background")
        if item.button?.image == nil { item.button?.title = "☾" }
        item.button?.toolTip = "Codex Background"
        let menu = NSMenu()
        for (title, action) in [
            ("设置…", #selector(openSettings)),
            ("启用或重新授权完整插件…", #selector(authorizeFullPlugin)),
            ("GPT 素材库…", #selector(openBackgroundLibrary)),
            ("管理开场视频…", #selector(openMediaLibrary)),
            ("播放一次开场动画", #selector(previewIntro)),
            ("关掉动画 / 背景", #selector(stopShow)),
        ] {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: "")
            entry.target = self
            menu.addItem(entry)
        }
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出 Codex Background", action: #selector(quitHelper), keyEquivalent: "")
        quit.target = self
        menu.addItem(quit)
        item.menu = menu
        statusItem = item
    }

    @objc private func authorizeFullPlugin() {
        NSApp.activate(ignoringOtherApps: true)
        setAutomaticLaunch(true)
    }

    @objc func openMediaLibrary() {
        if mediaLibrary == nil { mediaLibrary = MediaLibraryWindow(app: self) }
        guard let library = mediaLibrary else { return }
        library.refresh()
        if library.window?.isVisible != true { library.window?.center() }
        NSApp.activate(ignoringOtherApps: true)
        library.showWindow(nil)
        library.window?.makeKeyAndOrderFront(nil)
    }

    func refreshSettings() { settings?.refresh() }

    func update(_ change: (inout Config) -> Void) {
        change(&config)
        show?.apply(config)
        displayPrefs.alpha=config.residualAlpha; displayPrefs.publish()
        pendingSave?.cancel()
        let save=DispatchWorkItem { [weak self] in self?.config.save();self?.pendingSave=nil }
        pendingSave=save; DispatchQueue.main.asyncAfter(deadline:.now()+0.15,execute:save)
    }

    var menuReplay: IntroReplay?
    @objc func previewIntro() {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: targetBundleID).first,
              let target = findTargetWindow(pid: app.processIdentifier) else { return }
        menuReplay?.close()
        menuReplay = IntroReplay(url: introURL, target: target, pid: app.processIdentifier, volume: config.introVolume) { [weak self] in self?.menuReplay = nil }
    }
    @objc func stopShow() { menuReplay?.close(); show?.finish(fast: true) }

    @objc func quitHelper() { NSApp.terminate(nil) }

    func applicationWillTerminate(_ notification: Notification) {
        guard statusItem != nil else { return }
        pendingSave?.cancel()
        config.save()
    }

    @objc func openSettings() {
        if settings == nil { settings = SettingsWindow(app: self) }
        settings!.refresh()
        settings!.window?.center()
        NSApp.activate(ignoringOtherApps: true)
        settings!.showWindow(nil)
        settings!.window?.makeKeyAndOrderFront(nil)
    }
    /// 已经在后台运行时再次打开 App（启动台 / 聚焦搜索 / 双击）→ 弹出设置窗口
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openSettings(); return true
    }

    @discardableResult
    func startOnCurrentWindow(withIntro: Bool, exitWhenDone: Bool) -> Bool {
        guard show == nil,
              let app = NSRunningApplication.runningApplications(withBundleIdentifier: targetBundleID).first,
              let t = findTargetWindow(pid: app.processIdentifier) else { return false }
        start(pid: app.processIdentifier, target: t, withIntro: withIntro, exitWhenDone: exitWhenDone)
        return true
    }

    @objc func appLaunched(_ n: Notification) {
        guard let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == targetBundleID else { return }
        guard app.bundleURL?.resolvingSymlinksInPath().path == officialURL.resolvingSymlinksInPath().path else { return }
        if openingFallback {
            fullLaunch = false
            showAnimation(for: app, withIntro: config.playIntro)
        } else if pluginLaunch != nil {
            launchedPluginPID = app.processIdentifier
            fullLaunch = true
            showAnimation(for: app, withIntro: config.playIntro)
        } else if automaticLaunch, !oldHelperRunning,
                  checkingPID == nil, restartingPID == nil {
            checkColdLaunch(app)
        } else {
            fullLaunch = false
            showAnimation(for: app, withIntro: config.playIntro)
        }
    }

    private func showAnimation(for app: NSRunningApplication, withIntro: Bool) {
        guard !oldHelperRunning, config.playIntro || config.loopBackground else { return }
        show?.teardown()

        // 等主窗口出现，最多 30 秒
        let pid = app.processIdentifier, deadline = Date().addingTimeInterval(30)
        waiting?.invalidate()
        waiting = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            if let t = findTargetWindow(pid: pid) {
                timer.invalidate(); self.start(pid: pid, target: t, withIntro: withIntro, exitWhenDone: false)
            } else if Date() > deadline || app.isTerminated {
                timer.invalidate(); self.releaseIfIdle(); log("等不到 ChatGPT 主窗口，放弃这次")
            }
        }
    }

    @objc func appTerminated(_ n: Notification) {
        guard let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == targetBundleID else { return }
        waiting?.invalidate()
        waiting = nil
        show?.teardown()
        fullLaunch = false
        releaseIfIdle()
        let pid = app.processIdentifier
        if launchedPluginPID == pid {
            if let task = pluginLaunch, task.isRunning { task.terminate() }
            pluginLaunch = nil
            launchedPluginPID = nil
        }
        if checkingPID == pid { checkingPID = nil }
        guard restartingPID == pid else {
            displayPrefs.libraryRequest = ""
            return
        }
        restartingPID = nil
        if automaticLaunch, !oldHelperRunning { startFullPlugin() }
        else { openOriginalApplication() }
    }

    func start(pid: pid_t, target: TargetWindow, withIntro: Bool, exitWhenDone: Bool) {
        var s: Show!
        let t0 = Date()
        var visual = config
        let introSelection = selected("intro")
        let usesTarotSubtitles = introSelection == defaultMediaPreset
            || introSelection.lowercased().hasSuffix("白璃_intro.mov")
        let usesSwordSubtitles = introSelection == swordMediaPreset
        visual.showSubtitles = (usesTarotSubtitles || usesSwordSubtitles) && config.showSubtitles
        if usesSwordSubtitles {
            visual.subtitles = config.swordSubtitles
            visual.fadeStartSeconds = config.swordFadeStartSeconds
            visual.fadeDurationSeconds = config.swordFadeDurationSeconds
        } else if introSelection != defaultMediaPreset {
            visual.fadeStartSeconds = introURL.durationForIntro
        }
        visual.loopBackground = true
        s = Show(pid: pid, target: target, config: visual, withIntro: withIntro,
                 introURL: introURL, loopURL: loopURL) { [weak self] in
            if self?.show === s { self?.show = nil }
            self?.refreshSettings(); self?.releaseIfIdle()
            if exitWhenDone { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { exit(0) } }
        }
        show = s
        if fullLaunch && !exitWhenDone {
            let expected=handoffID
            let marker=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Codex-Background/presented-run.txt")
            let timer=Timer(timeInterval:0.25,repeats:true){ [weak self,weak s] t in
                guard let self,let s,self.show === s,self.handoffID == expected else {t.invalidate();return}
                guard s.phase == .revealed, (try? String(contentsOf:marker,encoding:.utf8)) == expected else{return}
                t.invalidate();log("背景画面和流光插件已就绪，完成交接");s.finish(fast:true)
            };RunLoop.main.add(timer,forMode:.common)
        }
        if let i = CommandLine.arguments.firstIndex(of: "--test-skip"), i + 1 < CommandLine.arguments.count,
           let sec = Double(CommandLine.arguments[i + 1]) {   // 测试用：N 秒后模拟点「跳过」
            DispatchQueue.main.asyncAfter(deadline: .now() + sec) { [weak s] in s?.skipIntro() }
        }
        log("从点击到浮层出现 \(Int(Date().timeIntervalSince(t0) * 1000))ms")
    }
}

extension URL {
    var durationForIntro: Double { let t=AVURLAsset(url:self).duration.seconds; return t.isFinite ? max(0,t-0.2) : 16 }
}
if CommandLine.arguments.contains("--check-media") {
    let root = Bundle.main.resourceURL!
    for intro in ["runtime/startup.mp4","wynneceles/intro.mp4","wynneceles/intro_sword.mp4"] {
        for loop in ["runtime/wallpaper.mp4","wynneceles/loop.mp4","wynneceles/loop_sword.mp4"] {
            let t = buildTimeline(intro: root.appendingPathComponent(intro), loop: root.appendingPathComponent(loop), repeats: 2)
            guard t.loopStart.seconds > 0, t.asset.duration.seconds > t.loopStart.seconds, !t.asset.tracks(withMediaType:.video).isEmpty else { exit(2) }
            print(intro, loop, t.loopStart.seconds, t.asset.duration.seconds)
        }
    }; exit(0)
}
if CommandLine.arguments.contains("--refresh-interface") {
    DistributedNotificationCenter.default().postNotificationName(refreshInterfaceNote, object:nil, userInfo:nil, deliverImmediately:true)
    exit(0)
}
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
