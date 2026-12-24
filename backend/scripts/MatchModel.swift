import Foundation
import FoundationModels

@main struct MatchModel {
    struct Request: Decodable {
        let instructions: String
        let prompt: String
        let choices: [String]
    }

    static func main() async {
        do {
            let input = FileHandle.standardInput.readDataToEndOfFile()
            let request = try JSONDecoder().decode(Request.self, from: input)
            guard case .available = SystemLanguageModel.default.availability else { exit(2) }
            let session = LanguageModelSession(instructions: request.instructions)
            let options = DynamicGenerationSchema(name: "Line", anyOf: request.choices)
            let root = DynamicGenerationSchema(name: "Reply", properties: [
                .init(name: "line", schema: options)
            ])
            let schema = try GenerationSchema(root: root, dependencies: [])
            let answer = try await session.respond(to: request.prompt, schema: schema,
                options: GenerationOptions(temperature: 0.8, maximumResponseTokens: 160))
            print(try answer.content.value(String.self, forProperty: "line"))
        } catch {
            exit(1)
        }
    }
}
