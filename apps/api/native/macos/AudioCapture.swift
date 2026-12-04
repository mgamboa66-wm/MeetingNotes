import CoreAudio
import Foundation
import Darwin

signal(SIGPIPE, SIG_IGN)

struct CaptureFailure: Error, CustomStringConvertible {
    let description: String
}

struct RecordingSummary {
    let fileName: String
    let bytes: UInt64
}

func checkStatus(_ status: OSStatus, action: String) throws {
    guard status == noErr else {
        throw CaptureFailure(description: "\(action) falló (OSStatus \(status)).")
    }
}

func emit(_ payload: [String: Any]) {
    guard
        let data = try? JSONSerialization.data(withJSONObject: payload),
        let line = String(data: data, encoding: .utf8)
    else { return }
    fputs(line + "\n", stdout)
    fflush(stdout)
}

final class Mp3FileWriter {
    private let url: URL
    private let process: Process
    private let inputPipe: Pipe
    private var isClosed = false

    static func executablePath() throws -> String {
        let environment = ProcessInfo.processInfo.environment
        let configured = environment["MEETINGNOTES_FFMPEG_PATH"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidates = [configured].compactMap { $0 } + (environment["PATH"] ?? "").split(separator: ":").map {
            URL(fileURLWithPath: String($0), isDirectory: true).appendingPathComponent("ffmpeg").path
        }
        guard let path = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            throw CaptureFailure(description: "Instala FFmpeg con el codificador libmp3lame y agrégalo al PATH.")
        }
        let ffprobeCandidates = [environment["MEETINGNOTES_FFPROBE_PATH"]].compactMap { $0 } + [
            URL(fileURLWithPath: path).deletingLastPathComponent().appendingPathComponent("ffprobe").path,
        ] + (environment["PATH"] ?? "").split(separator: ":").map {
            URL(fileURLWithPath: String($0), isDirectory: true).appendingPathComponent("ffprobe").path
        }
        guard let ffprobePath = ffprobeCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            throw CaptureFailure(description: "Instala ffprobe junto con FFmpeg y agrégalo al PATH.")
        }
        let ffprobe = Process()
        ffprobe.executableURL = URL(fileURLWithPath: ffprobePath)
        ffprobe.arguments = ["-version"]
        ffprobe.standardInput = FileHandle.nullDevice
        ffprobe.standardOutput = FileHandle.nullDevice
        ffprobe.standardError = FileHandle.nullDevice
        do {
            try ffprobe.run()
        } catch {
            throw CaptureFailure(description: "No se pudo iniciar ffprobe.")
        }
        ffprobe.waitUntilExit()
        guard ffprobe.terminationStatus == 0 else {
            throw CaptureFailure(description: "No se pudo iniciar ffprobe.")
        }
        let probe = Process()
        let output = Pipe()
        probe.executableURL = URL(fileURLWithPath: path)
        probe.arguments = ["-hide_banner", "-encoders"]
        probe.standardInput = FileHandle.nullDevice
        probe.standardOutput = output
        probe.standardError = FileHandle.nullDevice
        do {
            try probe.run()
        } catch {
            throw CaptureFailure(description: "No se pudo iniciar FFmpeg.")
        }
        let encoderList = output.fileHandleForReading.readDataToEndOfFile()
        probe.waitUntilExit()
        guard
            probe.terminationStatus == 0,
            String(data: encoderList, encoding: .utf8)?.contains("libmp3lame") == true
        else {
            throw CaptureFailure(description: "La instalación de FFmpeg no incluye el codificador MP3 libmp3lame.")
        }
        return path
    }

    init(url: URL, sampleRate: UInt32, ffmpegPath: String) throws {
        self.url = url
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw CaptureFailure(description: "No se pudo crear el archivo de grabación.")
        }

        let process = Process()
        let inputPipe = Pipe()
        process.executableURL = URL(fileURLWithPath: ffmpegPath)
        process.arguments = [
            "-hide_banner", "-loglevel", "error", "-y",
            "-f", "s16le", "-ar", String(sampleRate), "-ac", "1", "-i", "pipe:0",
            "-vn", "-codec:a", "libmp3lame", "-b:a", "128k",
            "-ar", "48000", "-ac", "1", "-map_metadata", "-1",
            "-f", "mp3", url.path,
        ]
        process.standardInput = inputPipe
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw CaptureFailure(description: "No se pudo iniciar el codificador MP3.")
        }
        self.process = process
        self.inputPipe = inputPipe
    }

    func append(_ samples: [Int16]) throws {
        guard !samples.isEmpty else { return }
        let data = samples.withUnsafeBytes { Data($0) }
        guard !isClosed, process.isRunning else {
            throw CaptureFailure(description: "El codificador MP3 dejó de estar disponible durante la captura.")
        }
        do {
            try inputPipe.fileHandleForWriting.write(contentsOf: data)
        } catch {
            throw CaptureFailure(description: "No se pudo escribir el audio en el codificador MP3.")
        }
    }

    func finish() throws -> UInt64 {
        guard !isClosed else { throw CaptureFailure(description: "El archivo MP3 ya estaba cerrado.") }
        try inputPipe.fileHandleForWriting.close()
        isClosed = true
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            throw CaptureFailure(description: "FFmpeg no pudo finalizar el archivo MP3.")
        }
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard let size = (attributes[.size] as? NSNumber)?.uint64Value, size > 0 else {
            throw CaptureFailure(description: "FFmpeg no generó un archivo MP3 válido.")
        }
        return size
    }

    func discard() throws {
        if !isClosed {
            try? inputPipe.fileHandleForWriting.close()
            isClosed = true
            if process.isRunning { process.terminate() }
            process.waitUntilExit()
        }
        if FileManager.default.fileExists(atPath: url.path) {
            try FileManager.default.removeItem(at: url)
        }
    }
}

final class BoundedRecordingWriter {
    private let queue = DispatchQueue(label: "local.meetingnotes.recording.writer", qos: .utility)
    private let availableSlots = DispatchSemaphore(value: 12)
    private let stateLock = NSLock()
    private var writer: Mp3FileWriter?
    private var recording = false
    private var failureMessage: String?

    init(url: URL, sampleRate: UInt32, ffmpegPath: String) throws {
        let writer = try Mp3FileWriter(url: url, sampleRate: sampleRate, ffmpegPath: ffmpegPath)
        self.writer = writer
        recording = true
    }

    func append(_ samples: [Int16]) {
        guard !samples.isEmpty else { return }

        stateLock.lock()
        let shouldWrite = recording && failureMessage == nil
        stateLock.unlock()
        guard shouldWrite else { return }

        guard availableSlots.wait(timeout: .now()) == .success else {
            setFailure("La escritura local no pudo seguir el ritmo del audio. Detén y descarta esta grabación.")
            return
        }

        queue.async { [weak self] in
            guard let self else { return }
            defer { self.availableSlots.signal() }
            do {
                try self.writer?.append(samples)
            } catch {
                self.setFailure(error.localizedDescription)
            }
        }
    }

    func finish() throws -> UInt64 {
        stateLock.lock()
        recording = false
        stateLock.unlock()

        return try queue.sync {
            guard let writer else {
                throw CaptureFailure(description: "No había un archivo de grabación abierto.")
            }
            stateLock.lock()
            let previousFailure = failureMessage
            stateLock.unlock()
            if let previousFailure {
                try? writer.discard()
                self.writer = nil
                throw CaptureFailure(description: previousFailure)
            }
            do {
                let bytes = try writer.finish()
                self.writer = nil
                return bytes
            } catch {
                try? writer.discard()
                self.writer = nil
                throw error
            }
        }
    }

    func discard() throws {
        stateLock.lock()
        recording = false
        stateLock.unlock()
        try queue.sync {
            try writer?.discard()
            writer = nil
        }
    }

    private func setFailure(_ message: String) {
        stateLock.lock()
        if failureMessage == nil { failureMessage = message }
        stateLock.unlock()
    }
}

final class SystemAudioCapture {
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateDeviceID = AudioObjectID(kAudioObjectUnknown)
    private var ioProcID: AudioDeviceIOProcID?
    private let audioQueue = DispatchQueue(label: "local.meetingnotes.audio-poc.io", qos: .userInitiated)
    private let meterLock = NSLock()
    private var latestRMS: Double = 0
    private var streamFormat = AudioStreamBasicDescription()
    private var recordingWriter: BoundedRecordingWriter?
    private var recordingURL: URL?
    private var started = false

    func start(recordingsDirectory: URL) throws -> String {
        let ffmpegPath = try Mp3FileWriter.executablePath()
        try FileManager.default.createDirectory(
            at: recordingsDirectory,
            withIntermediateDirectories: true
        )

        let microphoneID = try readDefaultInputDevice()
        let microphoneUID = try readDeviceUID(microphoneID)
        let microphoneChannels = try readInputChannelCount(microphoneID)
        guard microphoneChannels > 0 else {
            throw CaptureFailure(description: "macOS no reportó canales para el micrófono predeterminado.")
        }

        let tapDescription = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
        tapDescription.name = "MeetingNotes local audio recording"
        tapDescription.isPrivate = true
        tapDescription.muteBehavior = CATapMuteBehavior(rawValue: 0) ?? tapDescription.muteBehavior

        try checkStatus(
            AudioHardwareCreateProcessTap(tapDescription, &tapID),
            action: "Crear el tap de audio del sistema"
        )

        let tapUID = try readTapUID()
        let aggregateDescription: [String: Any] = [
            "name": "MeetingNotes local audio recording",
            "uid": UUID().uuidString,
            "private": true,
            "stacked": false,
            "master": microphoneUID,
            "subdevices": [[
                "uid": microphoneUID,
                "drift": true,
                "channels-in": microphoneChannels,
            ]],
            "taps": [[
                "uid": tapUID,
                "drift": true,
            ]],
        ]

        try checkStatus(
            AudioHardwareCreateAggregateDevice(aggregateDescription as CFDictionary, &aggregateDeviceID),
            action: "Combinar el micrófono y el audio del sistema"
        )

        streamFormat = try readInputStreamFormat(aggregateDeviceID)
        guard
            streamFormat.mFormatID == kAudioFormatLinearPCM,
            streamFormat.mFormatFlags & kAudioFormatFlagIsFloat != 0,
            streamFormat.mBitsPerChannel == 32,
            streamFormat.mChannelsPerFrame > 0,
            streamFormat.mSampleRate >= 8_000,
            streamFormat.mSampleRate <= 192_000
        else {
            throw CaptureFailure(description: "El dispositivo agregado devolvió un formato de audio no compatible con esta POC.")
        }

        let fileName = Self.makeRecordingFileName()
        let url = recordingsDirectory.appendingPathComponent(fileName, isDirectory: false)
        recordingURL = url
        recordingWriter = try BoundedRecordingWriter(
            url: url,
            sampleRate: UInt32(streamFormat.mSampleRate.rounded()),
            ffmpegPath: ffmpegPath
        )

        try checkStatus(
            AudioDeviceCreateIOProcIDWithBlock(&ioProcID, aggregateDeviceID, audioQueue) { [weak self] _, inputData, _, _, _ in
                self?.process(inputData)
            },
            action: "Registrar el lector de micrófono y audio del sistema"
        )

        try checkStatus(
            AudioDeviceStart(aggregateDeviceID, ioProcID),
            action: "Iniciar la grabación local"
        )
        started = true
        return fileName
    }

    func stop() throws -> RecordingSummary {
        stopAudioDevice()
        guard let recordingWriter, let recordingURL else {
            throw CaptureFailure(description: "No se encontró la grabación que debía cerrarse.")
        }

        do {
            let bytes = try recordingWriter.finish()
            self.recordingWriter = nil
            self.recordingURL = nil
            return RecordingSummary(fileName: recordingURL.lastPathComponent, bytes: bytes)
        } catch {
            try? recordingWriter.discard()
            self.recordingWriter = nil
            self.recordingURL = nil
            throw error
        }
    }

    func abort() throws {
        stopAudioDevice()
        let writer = recordingWriter
        recordingWriter = nil
        let url = recordingURL
        recordingURL = nil
        if let writer {
            try writer.discard()
        } else if let url, FileManager.default.fileExists(atPath: url.path) {
            try FileManager.default.removeItem(at: url)
        }
    }

    func level() -> Double {
        meterLock.lock()
        defer { meterLock.unlock() }
        return latestRMS
    }

    private func stopAudioDevice() {
        if aggregateDeviceID != AudioObjectID(kAudioObjectUnknown), let ioProcID {
            if started { AudioDeviceStop(aggregateDeviceID, ioProcID) }
            AudioDeviceDestroyIOProcID(aggregateDeviceID, ioProcID)
            self.ioProcID = nil
        }
        if aggregateDeviceID != AudioObjectID(kAudioObjectUnknown) {
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = AudioObjectID(kAudioObjectUnknown)
        }
        if tapID != AudioObjectID(kAudioObjectUnknown) {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
        started = false
    }

    private func process(_ inputData: UnsafePointer<AudioBufferList>) {
        do {
            let (samples, rms) = try mixToMono(inputData)
            meterLock.lock()
            latestRMS = rms
            meterLock.unlock()
            recordingWriter?.append(samples)
        } catch {
            emit(["type": "error", "message": error.localizedDescription])
        }
    }

    private func mixToMono(_ inputData: UnsafePointer<AudioBufferList>) throws -> ([Int16], Double) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
        let floatStride = MemoryLayout<Float>.stride
        let channelBuffers = buffers.compactMap { buffer -> (UnsafePointer<Float>, Int, Int)? in
            guard let data = buffer.mData, buffer.mNumberChannels > 0 else { return nil }
            let channels = Int(buffer.mNumberChannels)
            let frames = Int(buffer.mDataByteSize) / (floatStride * channels)
            guard frames > 0 else { return nil }
            return (UnsafePointer(data.assumingMemoryBound(to: Float.self)), channels, frames)
        }
        guard !channelBuffers.isEmpty else { return ([], 0) }

        let frameCount = channelBuffers.map(\.2).min() ?? 0
        let totalChannels = channelBuffers.reduce(0) { $0 + $1.1 }
        guard frameCount > 0, totalChannels > 0 else { return ([], 0) }

        var output = [Int16](repeating: 0, count: frameCount)
        var sumSquares = 0.0
        for frame in 0..<frameCount {
            var sum = 0.0
            for (samples, channels, _) in channelBuffers {
                let frameOffset = frame * channels
                for channel in 0..<channels {
                    let sample = Double(samples[frameOffset + channel])
                    if sample.isFinite { sum += sample }
                }
            }
            let mono = max(-1.0, min(1.0, sum / Double(totalChannels)))
            sumSquares += mono * mono
            output[frame] = Int16(mono * Double(Int16.max))
        }

        return (output, min(1, sqrt(sumSquares / Double(frameCount))))
    }

    private func readTapUID() throws -> String {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size = UInt32(MemoryLayout<CFString>.stride)
        var uid: CFString = "" as CFString
        let status = withUnsafeMutablePointer(to: &uid) { pointer in
            AudioObjectGetPropertyData(tapID, &address, 0, nil, &size, pointer)
        }
        try checkStatus(status, action: "Leer el identificador del tap")
        return uid as String
    }

    private func readDefaultInputDevice() throws -> AudioObjectID {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultInputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size = UInt32(MemoryLayout<AudioObjectID>.size)
        var deviceID = AudioObjectID(kAudioObjectUnknown)
        let status = AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            0,
            nil,
            &size,
            &deviceID
        )
        try checkStatus(status, action: "Buscar el micrófono predeterminado")
        guard deviceID != AudioObjectID(kAudioObjectUnknown) else {
            throw CaptureFailure(description: "macOS no tiene un micrófono predeterminado disponible.")
        }
        return deviceID
    }

    private func readDeviceUID(_ deviceID: AudioObjectID) throws -> String {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size = UInt32(MemoryLayout<CFString>.stride)
        var uid: CFString = "" as CFString
        let status = withUnsafeMutablePointer(to: &uid) { pointer in
            AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, pointer)
        }
        try checkStatus(status, action: "Leer el identificador del micrófono")
        return uid as String
    }

    private func readInputChannelCount(_ deviceID: AudioObjectID) throws -> Int {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioDevicePropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        try checkStatus(
            AudioObjectGetPropertyDataSize(deviceID, &address, 0, nil, &size),
            action: "Consultar los canales del micrófono"
        )
        let storage = UnsafeMutableRawPointer.allocate(
            byteCount: Int(size),
            alignment: MemoryLayout<AudioBufferList>.alignment
        )
        defer { storage.deallocate() }
        let audioBufferList = storage.bindMemory(to: AudioBufferList.self, capacity: 1)
        try checkStatus(
            AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, audioBufferList),
            action: "Leer los canales del micrófono"
        )
        return UnsafeMutableAudioBufferListPointer(audioBufferList)
            .reduce(0) { $0 + Int($1.mNumberChannels) }
    }

    private func readInputStreamFormat(_ deviceID: AudioObjectID) throws -> AudioStreamBasicDescription {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamFormat,
            mScope: kAudioDevicePropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        try checkStatus(
            AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, &format),
            action: "Consultar el formato del dispositivo de grabación"
        )
        return format
    }

    private static func makeRecordingFileName() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss"
        let suffix = UUID().uuidString.prefix(8).lowercased()
        return "MeetingNotes-\(formatter.string(from: Date()))-\(suffix).mp3"
    }
}

guard CommandLine.arguments.count >= 2 else {
    emit(["type": "error", "message": "Falta indicar la carpeta local de grabaciones."])
    exit(2)
}

let recordingsDirectory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let capture = SystemAudioCapture()
let recordingFile: String
do {
    recordingFile = try capture.start(recordingsDirectory: recordingsDirectory)
} catch {
    try? capture.abort()
    emit(["type": "error", "message": error.localizedDescription])
    exit(1)
}

emit(["type": "ready", "fileName": recordingFile])
let meterTimer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
meterTimer.schedule(deadline: .now(), repeating: .milliseconds(100))
meterTimer.setEventHandler {
    emit(["type": "meter", "rms": capture.level()])
}
meterTimer.resume()

var command: String?
while let line = readLine() {
    let normalized = line.trimmingCharacters(in: .whitespacesAndNewlines)
    if normalized == "stop" || normalized == "cancel" {
        command = normalized
        break
    }
}
meterTimer.cancel()

if command == "cancel" {
    do {
        try capture.abort()
        emit(["type": "cancelled"])
        exit(0)
    } catch {
        emit(["type": "error", "message": error.localizedDescription])
        exit(1)
    }
}

do {
    let summary = try capture.stop()
    emit(["type": "stopped", "fileName": summary.fileName, "bytes": summary.bytes])
    exit(0)
} catch {
    try? capture.abort()
    emit(["type": "error", "message": error.localizedDescription])
    exit(1)
}
