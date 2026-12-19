import Foundation

struct Addendum: Codable, Equatable {
    let date: Date
    let text: String
}

struct Visit: Codable, Equatable, Identifiable {
    let id = UUID()
    var start: Date
    var report = ""
    var findings = ""
    var assessment = ""
    var plan = ""
    var pain: Int?
    var function: Int?
    var patient = 0
    var helfo = 0
    var payment = "Outstanding"
    var finalized: Date?
    var additions: [Addendum] = []

    enum CodingKeys: String, CodingKey {
        case start, report, findings, assessment, plan, pain, function, patient, helfo, payment, finalized, additions
    }

    var ready: Bool {
        finalized == nil && start <= .now && [report, findings, assessment, plan].allSatisfy {
            !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }
}

struct CaseFile: Codable, Equatable, Identifiable {
    let name: String
    let focus: String
    let goal: String
    var visits: [Visit]
    var id: String { name }
}

struct Journal: Codable, Equatable {
    var cases: [CaseFile]

    static func examples() -> Self {
        let calendar = Calendar.current
        func visit(_ days: Int, _ hour: Int, _ pain: Int?, _ function: Int?, _ report: String = "",
                   _ findings: String = "", _ assessment: String = "", _ plan: String = "",
                   signed: Bool = false, payment: String = "Card") -> Visit {
            let day = calendar.date(byAdding: .day, value: -days, to: Date.now)!
            let time = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day)!
            let start = min(time, .now)
            return Visit(start: start, report: report, findings: findings, assessment: assessment, plan: plan,
                         pain: pain, function: function, patient: 220, helfo: 340, payment: payment,
                         finalized: signed ? start : nil)
        }
        return Journal(cases: [
            CaseFile(name: "Nora Vik", focus: "Left knee", goal: "Walk down two flights of stairs without a pause.", visits: [
                visit(21, 9, 7, 3, "Stops at each landing.", "Left knee flexion 95°.", "Stairs limited by pain.", "Track pauses on the way to work.", signed: true),
                visit(14, 9, 5, 5, "One pause on the way down.", "Flexion 108°. Uses the rail.", "Better control on the first flight.", "Repeat stair test next visit.", signed: true),
                visit(7, 9, 4, 6, "One short pause after work.", "Flexion 115°. Light rail support.", "Fatigue on the last steps.", "Record stairs before and after work.", signed: true, payment: "Vipps"),
                visit(0, 9, 3, 8, "Two flights without a pause this morning.", "Flexion 122°. Ten controlled step-downs.", "First full descent. Still uses the rail after work.", "Review stair diary in one week.")
            ]),
            CaseFile(name: "Emil Lund", focus: "Right shoulder", goal: "Reach the top shelf with a full mug.", visits: [
                visit(8, 10, 6, 4, "Avoids overhead reach.", "Active elevation 120°.", "Reach limited under load.", "Record shelf height at home.", signed: true, payment: "Outstanding"),
                visit(0, 10, nil, nil)
            ]),
            CaseFile(name: "Selma Berg", focus: "Ankle", goal: "Run the park loop without stopping.", visits: [
                visit(0, 8, 2, 7, "Completed half the loop.", "Single leg balance 25 s.", "Improved stability on flat ground.", "Review activity log.", signed: true, payment: "Vipps")
            ]),
            CaseFile(name: "Jonas Mo", focus: "Lower back", goal: "Sit through a 45-minute commute.", visits: [
                visit(0, 11, nil, nil, payment: "Outstanding")
            ])
        ])
    }

    func monthlyTotals(_ date: Date) -> [(String, Int)] {
        let visits = cases.flatMap(\.visits).filter {
            $0.finalized != nil && Calendar.current.isDate($0.start, equalTo: date, toGranularity: .month)
        }
        let methods = ["Card", "Vipps", "Cash", "Outstanding"].map { method in
            (method, visits.filter { $0.payment == method }.reduce(0) { $0 + $1.patient })
        }
        return [("Revenue", visits.reduce(0) { $0 + $1.patient + $1.helfo })] + methods
            + [("Helfo receivable", visits.reduce(0) { $0 + $1.helfo })]
    }

    func csv(_ date: Date) -> String {
        let month = date.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month())
        return "demo_month,category,NOK\n" + monthlyTotals(date).map { "\(month),\($0.0),\($0.1)\n" }.joined()
    }

    func export() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        encoder.dateEncodingStrategy = .iso8601
        return try encoder.encode(self)
    }
}
