import AVFoundation
import Speech

// 只接受本窗口录下的单句 PCM，不读取文件，不把音频交给服务器。
final class SpeechPractice {
    private var task: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var reply: ((Any?, String?) -> Void)?
    private var requestId = UUID()

    func cancel() {
        finish("", id: requestId, status: "cancelled")
    }

    private func finish(_ text: String, id: UUID, status: String = "done") {
        guard requestId == id, let callback = reply else { return }
        requestId = UUID()
        reply = nil
        task?.cancel()
        task = nil
        recognizer = nil
        callback(["text": text, "status": status], nil)
    }

    func recognize(_ pcm: String, replyHandler: @escaping (Any?, String?) -> Void) {
        cancel()
        guard pcm.utf8.count <= 750000, let data = Data(base64Encoded: pcm),
              !data.isEmpty, data.count % 2 == 0,
              let engine = SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
              engine.supportsOnDeviceRecognition else {
            replyHandler(["text": "", "status": "unavailable"], nil)
            return
        }
        reply = replyHandler
        let id = requestId
        DispatchQueue.main.asyncAfter(deadline: .now()+30) { [weak self] in
            if self?.task == nil {
                self?.finish("", id: id, status: "waiting")
            }
        }
        SFSpeechRecognizer.requestAuthorization { [weak self] auth in
            DispatchQueue.main.async {
                guard let self = self, self.requestId == id else { return }
                guard auth == .authorized, engine.supportsOnDeviceRecognition else {
                    self.finish("", id: id, status: auth == .authorized ? "unavailable" : "denied")
                    return
                }
                let frames = AVAudioFrameCount(data.count / 2)
                guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
                      let audio = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
                      let samples = audio.int16ChannelData?[0] else {
                    self.finish("", id: id, status: "unavailable")
                    return
                }
                audio.frameLength = frames
                _ = data.copyBytes(to: UnsafeMutableBufferPointer(start: samples, count: Int(frames)))
                let request = SFSpeechAudioBufferRecognitionRequest()
                request.requiresOnDeviceRecognition = true
                request.shouldReportPartialResults = false
                self.recognizer = engine
                self.task = engine.recognitionTask(with: request) { [weak self] result, error in
                    if result?.isFinal == true || error != nil {
                        let text = result?.bestTranscription.formattedString ?? ""
                        DispatchQueue.main.async { self?.finish(text, id: id) }
                    }
                }
                request.append(audio)
                request.endAudio()
                DispatchQueue.main.asyncAfter(deadline: .now()+12) { [weak self] in
                    self?.finish("", id: id, status: "timeout")
                }
            }
        }
    }
}
