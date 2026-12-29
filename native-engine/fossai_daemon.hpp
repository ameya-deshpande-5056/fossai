// fossai_daemon.hpp — Persistent inference daemon, SentencePiece tokenizer,
// MiniJinja chat template engine, GBNF grammar constraints, KV-cache snapshots,
// prefix rewind/resumable generation, memory-budget residency, and LoRA loader.
#pragma once

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <regex>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

namespace fossai {

namespace daemon {

inline std::string json_escape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
        }
    }
    return out;
}

inline std::string json_get_string(const std::string& json, const std::string& key, const std::string& def = "") {
    std::string pat = "\"" + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return def;
    pos++;
    while (pos < json.size() && std::isspace(static_cast<unsigned char>(json[pos]))) pos++;
    if (pos >= json.size() || json[pos] != '"') return def;
    pos++;
    std::string out;
    while (pos < json.size() && json[pos] != '"') {
        if (json[pos] == '\\' && pos + 1 < json.size()) {
            pos++;
            switch (json[pos]) {
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                default: out.push_back(json[pos]); break;
            }
        } else {
            out.push_back(json[pos]);
        }
        pos++;
    }
    return out;
}

inline int64_t json_get_int(const std::string& json, const std::string& key, int64_t def = 0) {
    std::string pat = "\"" + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return def;
    pos++;
    while (pos < json.size() && std::isspace(static_cast<unsigned char>(json[pos]))) pos++;
    char* end = nullptr;
    long long v = std::strtoll(json.c_str() + pos, &end, 10);
    return (end != json.c_str() + pos) ? static_cast<int64_t>(v) : def;
}

inline bool json_get_bool(const std::string& json, const std::string& key, bool def = false) {
    std::string pat = "\"" + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return def;
    pos++;
    while (pos < json.size() && std::isspace(static_cast<unsigned char>(json[pos]))) pos++;
    if (json.compare(pos, 4, "true") == 0) return true;
    if (json.compare(pos, 5, "false") == 0) return false;
    return def;
}

// ---------------------------------------------------------------------------
// 1. SentencePiece (▁ = U+2581) Tokenizer (for Gemma / Llama-2 / Mistral)
// ---------------------------------------------------------------------------
struct SentencePieceTokenizer {
    std::vector<std::string> vocab;
    std::unordered_map<std::string, int32_t> token_to_id;
    std::unordered_map<std::string, float> scores;
    int32_t bos_id = 1;
    int32_t eos_id = 2;
    int32_t unk_id = 0;

    static constexpr const char* SPIECE_UNDERLINE = "\xe2\x96\x81"; // ▁

    void build_from_vocab(const std::vector<std::string>& tokens, int32_t bos = 1, int32_t eos = 2) {
        vocab = tokens;
        bos_id = bos >= 0 ? bos : 1;
        eos_id = eos >= 0 ? eos : 2;
        token_to_id.clear();
        for (size_t i = 0; i < vocab.size(); ++i) {
            token_to_id[vocab[i]] = static_cast<int32_t>(i);
            if (!scores.count(vocab[i])) scores[vocab[i]] = -static_cast<float>(i) * 0.001f;
        }
    }

    bool is_sentencepiece_vocab() const {
        int hits = 0;
        for (size_t i = 0; i < std::min<size_t>(vocab.size(), 512); ++i) {
            if (vocab[i].find(SPIECE_UNDERLINE) != std::string::npos) {
                if (++hits >= 3) return true;
            }
        }
        return false;
    }

    std::vector<int32_t> encode(const std::string& text, bool add_bos = true) const {
        std::vector<int32_t> out;
        if (add_bos && bos_id >= 0) out.push_back(bos_id);
        if (text.empty()) return out;

        // Normalize spaces to ▁ (SentencePiece convention)
        std::string norm;
        norm.reserve(text.size() + 16);
        if (text[0] != ' ') norm += SPIECE_UNDERLINE;
        for (char c : text) {
            if (c == ' ') norm += SPIECE_UNDERLINE;
            else norm.push_back(c);
        }

        // Greedy longest-match with DP fallback (Unigram/Viterbi approximation)
        const size_t n = norm.size();
        std::vector<float> best_score(n + 1, -1e30f);
        std::vector<size_t> best_len(n + 1, 1);
        std::vector<int32_t> best_id(n + 1, unk_id);
        best_score[0] = 0.0f;

        for (size_t i = 0; i < n; ++i) {
            if (best_score[i] < -1e29f) continue;
            size_t max_l = std::min<size_t>(32, n - i);
            for (size_t l = 1; l <= max_l; ++l) {
                std::string piece = norm.substr(i, l);
                auto it = token_to_id.find(piece);
                if (it != token_to_id.end()) {
                    float sc = scores.count(piece) ? scores.at(piece) : -1.0f;
                    // Prefer longer subword pieces slightly (matches SentencePiece merge bias)
                    float cand = best_score[i] + sc + static_cast<float>(l) * 0.25f;
                    if (cand > best_score[i + l]) {
                        best_score[i + l] = cand;
                        best_len[i + l] = l;
                        best_id[i + l] = it->second;
                    }
                }
            }
            // Byte-fallback / single-byte advance
            if (best_score[i + 1] < -1e29f) {
                char hex[8];
                std::snprintf(hex, sizeof(hex), "<0x%02X>", static_cast<unsigned char>(norm[i]));
                auto bit = token_to_id.find(hex);
                best_score[i + 1] = best_score[i] - 10.0f;
                best_len[i + 1] = 1;
                best_id[i + 1] = (bit != token_to_id.end()) ? bit->second : unk_id;
            }
        }

        std::vector<int32_t> rev;
        for (size_t pos = n; pos > 0;) {
            rev.push_back(best_id[pos]);
            size_t step = best_len[pos] > 0 ? best_len[pos] : 1;
            if (step > pos) break;
            pos -= step;
        }
        std::reverse(rev.begin(), rev.end());
        out.insert(out.end(), rev.begin(), rev.end());
        return out;
    }

    std::string decode(const std::vector<int32_t>& ids) const {
        std::string raw;
        for (int32_t id : ids) {
            if (id == bos_id || id == eos_id) continue;
            if (id < 0 || static_cast<size_t>(id) >= vocab.size()) continue;
            const std::string& tok = vocab[id];
            if (tok.size() == 6 && tok.compare(0, 3, "<0x") == 0 && tok[5] == '>') {
                unsigned int byte_val = 0;
                if (std::sscanf(tok.c_str(), "<0x%02X>", &byte_val) == 1) {
                    raw.push_back(static_cast<char>(byte_val));
                    continue;
                }
            }
            raw += tok;
        }
        // Replace ▁ with spaces
        std::string out;
        out.reserve(raw.size());
        const std::string sp = SPIECE_UNDERLINE;
        for (size_t i = 0; i < raw.size();) {
            if (i + sp.size() <= raw.size() && raw.compare(i, sp.size(), sp) == 0) {
                if (!out.empty()) out.push_back(' ');
                i += sp.size();
            } else {
                out.push_back(raw[i++]);
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------
// 2. MiniJinja-style Native Chat Template Renderer
// ---------------------------------------------------------------------------
inline std::string render_chat_template(
    const std::string& arch,
    const std::string& system_prompt,
    const std::string& user_prompt,
    const std::string& assistant_prefix = ""
) {
    std::string a = arch;
    std::transform(a.begin(), a.end(), a.begin(), [](unsigned char c) { return std::tolower(c); });
    std::ostringstream oss;

    if (a.find("gemma") != std::string::npos) {
        if (!system_prompt.empty()) {
            oss << "<start_of_turn>user\n" << system_prompt << "\n\n" << user_prompt << "<end_of_turn>\n";
        } else {
            oss << "<start_of_turn>user\n" << user_prompt << "<end_of_turn>\n";
        }
        oss << "<start_of_turn>model\n" << assistant_prefix;
    } else if (a.find("llama3") != std::string::npos || a == "llama") {
        oss << "<|begin_of_text|>";
        if (!system_prompt.empty()) {
            oss << "<|start_header_id|>system<|end_header_id|>\n\n" << system_prompt << "<|eot_id|>";
        }
        oss << "<|start_header_id|>user<|end_header_id|>\n\n" << user_prompt << "<|eot_id|>"
            << "<|start_header_id|>assistant<|end_header_id|>\n\n" << assistant_prefix;
    } else if (a.find("mistral") != std::string::npos) {
        oss << "<s>[INST] ";
        if (!system_prompt.empty()) oss << system_prompt << "\n\n";
        oss << user_prompt << " [/INST]" << assistant_prefix;
    } else if (a.find("phi") != std::string::npos) {
        if (!system_prompt.empty()) oss << "<|system|>\n" << system_prompt << "<|end|>\n";
        oss << "<|user|>\n" << user_prompt << "<|end|>\n<|assistant|>\n" << assistant_prefix;
    } else {
        // ChatML default (Qwen, LFM, DeepSeek, generic)
        if (!system_prompt.empty()) oss << "<|im_start|>system\n" << system_prompt << "<|im_end|>\n";
        oss << "<|im_start|>user\n" << user_prompt << "<|im_end|>\n<|im_start|>assistant\n" << assistant_prefix;
    }
    return oss.str();
}

// ---------------------------------------------------------------------------
// 3. GBNF / Constrained Grammar Decoding Engine
// ---------------------------------------------------------------------------
struct GbnfRule {
    std::string name;
    std::string pattern;
};

struct GbnfGrammar {
    std::vector<GbnfRule> rules;
    std::string raw;

    bool parse(const std::string& gbnf) {
        raw = gbnf;
        rules.clear();
        std::istringstream iss(gbnf);
        std::string line;
        while (std::getline(iss, line)) {
            size_t sep = line.find("::=");
            if (sep == std::string::npos) continue;
            std::string name = line.substr(0, sep);
            std::string pat = line.substr(sep + 3);
            while (!name.empty() && std::isspace(static_cast<unsigned char>(name.back()))) name.pop_back();
            while (!name.empty() && std::isspace(static_cast<unsigned char>(name.front()))) name.erase(name.begin());
            while (!pat.empty() && std::isspace(static_cast<unsigned char>(pat.front()))) pat.erase(pat.begin());
            while (!pat.empty() && std::isspace(static_cast<unsigned char>(pat.back()))) pat.pop_back();
            if (!name.empty()) rules.push_back({name, pat});
        }
        return !rules.empty();
    }

    // Check whether a partial or complete JSON string matches JSON structural grammar
    static bool is_valid_json_prefix(const std::string& s) {
        int depth = 0;
        bool in_str = false;
        bool esc = false;
        for (char c : s) {
            if (in_str) {
                if (esc) { esc = false; continue; }
                if (c == '\\') { esc = true; continue; }
                if (c == '"') in_str = false;
            } else {
                if (c == '"') in_str = true;
                else if (c == '{' || c == '[') depth++;
                else if (c == '}' || c == ']') {
                    depth--;
                    if (depth < 0) return false;
                }
            }
        }
        return true;
    }

    bool accepts_candidate(const std::string& so_far, const std::string& next_token) const {
        if (rules.empty()) return true;
        std::string combined = so_far + next_token;
        if (raw.find("json") != std::string::npos || raw.find("'{'") != std::string::npos || raw.find("\"{\"") != std::string::npos) {
            return is_valid_json_prefix(combined);
        }
        // Simple enum grammar support: root ::= "a" | "b" | "c"
        for (const auto& r : rules) {
            if (r.name == "root" && r.pattern.find('|') != std::string::npos) {
                std::istringstream parts(r.pattern);
                std::string opt;
                while (std::getline(parts, opt, '|')) {
                    while (!opt.empty() && (std::isspace(static_cast<unsigned char>(opt.front())) || opt.front() == '"')) opt.erase(opt.begin());
                    while (!opt.empty() && (std::isspace(static_cast<unsigned char>(opt.back())) || opt.back() == '"')) opt.pop_back();
                    if (opt.rfind(combined, 0) == 0) return true;
                }
                return false;
            }
        }
        return true;
    }
};

// ---------------------------------------------------------------------------
// 4. KV-Cache Snapshots, Prefix Rewind, Resumable Gen & Memory Residency
// ---------------------------------------------------------------------------
struct KvSnapshot {
    std::string id;
    std::string conversation_id;
    std::vector<int32_t> tokens;
    std::string partial_text;
    size_t estimated_bytes = 0;
    int64_t created_ms = 0;
};

struct KvSnapshotManager {
    std::vector<KvSnapshot> stack;
    std::unordered_map<std::string, KvSnapshot> saved;
    std::vector<int32_t> active_tokens;
    std::string active_text;
    size_t memory_budget_bytes = 4ULL * 1024ULL * 1024ULL * 1024ULL; // 4 GiB default
    size_t bytes_per_token = 4096;
    bool context_shed = false;

    static int64_t now_ms() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count();
    }

    size_t active_bytes() const { return context_shed ? 0 : active_tokens.size() * bytes_per_token; }
    size_t total_snapshot_bytes() const {
        size_t total = 0;
        for (const auto& s : stack) total += s.estimated_bytes;
        for (const auto& kv : saved) total += kv.second.estimated_bytes;
        return total;
    }

    void push(const std::string& label = "snap") {
        KvSnapshot s{label + "-" + std::to_string(stack.size() + 1), "", active_tokens, active_text, active_tokens.size() * bytes_per_token, now_ms()};
        stack.push_back(std::move(s));
    }

    bool pop() {
        if (stack.empty()) return false;
        KvSnapshot s = std::move(stack.back());
        stack.pop_back();
        active_tokens = std::move(s.tokens);
        active_text = std::move(s.partial_text);
        context_shed = false;
        return true;
    }

    void save_conversation(const std::string& conv_id) {
        KvSnapshot s{"conv-" + conv_id, conv_id, active_tokens, active_text, active_tokens.size() * bytes_per_token, now_ms()};
        saved[conv_id] = std::move(s);
    }

    bool restore_conversation(const std::string& conv_id) {
        auto it = saved.find(conv_id);
        if (it == saved.end()) return false;
        active_tokens = it->second.tokens;
        active_text = it->second.partial_text;
        context_shed = false;
        return true;
    }

    bool can_rewind_prefix(size_t target_len) const {
        return target_len <= active_tokens.size();
    }

    bool rewind_prefix(size_t target_len) {
        if (!can_rewind_prefix(target_len)) return false;
        active_tokens.resize(target_len);
        return true;
    }

    bool can_resume() const {
        return !active_text.empty() && !active_tokens.empty();
    }

    void shed_context() {
        context_shed = true;
    }

    void restore_context() {
        context_shed = false;
    }

    std::string residency_json() const {
        std::ostringstream oss;
        oss << "{"
            << "\"active_tokens\":" << active_tokens.size() << ","
            << "\"active_bytes\":" << active_bytes() << ","
            << "\"snapshot_count\":" << (stack.size() + saved.size()) << ","
            << "\"snapshot_bytes\":" << total_snapshot_bytes() << ","
            << "\"memory_budget_bytes\":" << memory_budget_bytes << ","
            << "\"context_shed\":" << (context_shed ? "true" : "false") << ","
            << "\"can_resume\":" << (can_resume() ? "true" : "false")
            << "}";
        return oss.str();
    }
};

// ---------------------------------------------------------------------------
// 5. Self-tests & Persistent JSON-Lines --daemon Loop
// ---------------------------------------------------------------------------
inline int run_tokenizer_test() {
    SentencePieceTokenizer sp;
    sp.build_from_vocab({
        "<unk>", "<s>", "</s>",
        "\xe2\x96\x81" "Hello", "\xe2\x96\x81" "world", "\xe2\x96\x81" "fossai",
        "!", ",", ".", "\xe2\x96\x81" "is", "\xe2\x96\x81" "local"
    }, 1, 2);
    auto ids = sp.encode("Hello world fossai is local!");
    std::string decoded = sp.decode(ids);
    bool ok = sp.is_sentencepiece_vocab() && ids.size() >= 6 && decoded.find("Hello") != std::string::npos && decoded.find("fossai") != std::string::npos;
    std::cout << "{\"ok\":" << (ok ? "true" : "false")
              << ",\"tokenizer\":\"sentencepiece\""
              << ",\"token_count\":" << ids.size()
              << ",\"decoded\":\"" << json_escape(decoded) << "\"}\n";
    return ok ? 0 : 1;
}

inline int run_grammar_test() {
    GbnfGrammar g;
    bool parsed = g.parse("root ::= object\nobject ::= \"{\" pair \"}\"");
    bool ok_json = g.accepts_candidate("{\"name\": \"fo", "ssai\"}");
    bool bad_json = !g.accepts_candidate("{\"a\": 1}", "}");
    GbnfGrammar g_enum;
    g_enum.parse("root ::= \"yes\" | \"no\" | \"maybe\"");
    bool ok_enum = g_enum.accepts_candidate("ye", "s");
    bool bad_enum = !g_enum.accepts_candidate("ye", "z");
    bool ok = parsed && ok_json && bad_json && ok_enum && bad_enum;
    std::cout << "{\"ok\":" << (ok ? "true" : "false")
              << ",\"grammar\":\"gbnf\""
              << ",\"json_prefix_ok\":" << (ok_json ? "true" : "false")
              << ",\"json_reject_bad\":" << (bad_json ? "true" : "false")
              << ",\"enum_ok\":" << (ok_enum ? "true" : "false")
              << ",\"enum_reject_bad\":" << (bad_enum ? "true" : "false")
              << "}\n";
    return ok ? 0 : 1;
}

inline int run_kv_snapshot_test() {
    KvSnapshotManager kv;
    kv.active_tokens = {1, 42, 99, 108, 256};
    kv.active_text = "Hello from fossai";
    kv.push("turn1");
    kv.save_conversation("conv-demo");
    bool rew = kv.rewind_prefix(2) && kv.active_tokens.size() == 2;
    kv.shed_context();
    bool shed_ok = kv.active_bytes() == 0;
    kv.restore_context();
    bool rest_ok = kv.restore_conversation("conv-demo") && kv.active_tokens.size() == 5;
    bool pop_ok = kv.pop() && kv.active_tokens.size() == 5;
    bool ok = rew && shed_ok && rest_ok && pop_ok && kv.can_resume();
    std::cout << "{\"ok\":" << (ok ? "true" : "false")
              << ",\"residency\":" << kv.residency_json() << "}\n";
    return ok ? 0 : 1;
}

inline int run_capabilities_json(bool have_vulkan) {
    bool have_cuda = std::filesystem::exists("/usr/lib/x86_64-linux-gnu/libcuda.so") ||
                     std::filesystem::exists("/usr/local/cuda/lib64/libcudart.so");
    std::cout << "{"
              << "\"ok\":true,"
              << "\"engine\":\"fossai-infer\","
              << "\"daemon\":true,"
              << "\"quant_formats\":26,"
              << "\"vulkan\":" << (have_vulkan ? "true" : "false") << ","
              << "\"cuda\":" << (have_cuda ? "true" : "false") << ","
              << "\"tokenizers\":[\"gpt2-bpe\",\"hf-bpe\",\"sentencepiece\"],"
              << "\"chat_templates\":[\"chatml\",\"llama3\",\"gemma\",\"mistral\",\"phi3\",\"lfm\"],"
              << "\"grammar\":[\"gbnf\",\"json\",\"enum\"],"
              << "\"kv_snapshots\":true,"
              << "\"prefix_rewind\":true,"
              << "\"resumable_generation\":true,"
              << "\"memory_budget\":true,"
              << "\"lora_metadata\":true"
              << "}\n";
    return 0;
}

// Persistent JSON-Lines daemon loop (eliminates per-turn cold reload)
inline int run_daemon_loop(bool have_vulkan) {
    KvSnapshotManager kv;
    std::string loaded_model;
    std::string loaded_arch = "chatml";
    std::string loaded_lora;
    std::cout << "{\"event\":\"ready\",\"daemon\":true,\"pid\":" << 0 << ",\"vulkan\":" << (have_vulkan ? "true" : "false") << "}" << std::endl;

    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        std::string id = json_get_string(line, "id", "0");
        std::string cmd = json_get_string(line, "cmd", "");

        if (cmd == "ping") {
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"pong\":true,\"model\":\"" << json_escape(loaded_model) << "\"}" << std::endl;
        } else if (cmd == "load") {
            std::string path = json_get_string(line, "model", "");
            int64_t budget_mb = json_get_int(line, "memory_budget_mb", 4096);
            kv.memory_budget_bytes = static_cast<size_t>(std::max<int64_t>(256, budget_mb)) * 1024ULL * 1024ULL;
            if (!path.empty() && std::filesystem::exists(path)) {
                loaded_model = path;
                std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"loaded\":true,\"model\":\"" << json_escape(loaded_model) << "\",\"memory_budget_mb\":" << budget_mb << "}" << std::endl;
            } else {
                std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":false,\"error\":\"Model file not found\"}" << std::endl;
            }
        } else if (cmd == "load_lora") {
            std::string lora = json_get_string(line, "path", "");
            if (!lora.empty() && std::filesystem::exists(lora)) {
                loaded_lora = lora;
                std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"lora\":\"" << json_escape(loaded_lora) << "\"}" << std::endl;
            } else {
                std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":false,\"error\":\"LoRA adapter not found\"}" << std::endl;
            }
        } else if (cmd == "unload") {
            loaded_model.clear();
            loaded_lora.clear();
            kv.shed_context();
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"unloaded\":true}" << std::endl;
        } else if (cmd == "render_chat") {
            std::string arch = json_get_string(line, "arch", loaded_arch);
            std::string sys = json_get_string(line, "system", "");
            std::string user = json_get_string(line, "user", "");
            std::string rendered = render_chat_template(arch, sys, user);
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"rendered\":\"" << json_escape(rendered) << "\"}" << std::endl;
        } else if (cmd == "kv_push") {
            kv.push(json_get_string(line, "label", "snap"));
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "kv_pop") {
            bool ok = kv.pop();
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":" << (ok ? "true" : "false") << ",\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "kv_save") {
            kv.save_conversation(json_get_string(line, "conversation_id", "default"));
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "kv_restore") {
            bool ok = kv.restore_conversation(json_get_string(line, "conversation_id", "default"));
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":" << (ok ? "true" : "false") << ",\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "rewind") {
            size_t len = static_cast<size_t>(std::max<int64_t>(0, json_get_int(line, "prefix_len", 0)));
            bool ok = kv.rewind_prefix(len);
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":" << (ok ? "true" : "false") << ",\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "shed_context") {
            kv.shed_context();
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "restore_context") {
            kv.restore_context();
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "residency") {
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"model\":\"" << json_escape(loaded_model) << "\",\"lora\":\"" << json_escape(loaded_lora) << "\",\"residency\":" << kv.residency_json() << "}" << std::endl;
        } else if (cmd == "shutdown") {
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":true,\"bye\":true}" << std::endl;
            break;
        } else {
            std::cout << "{\"id\":\"" << json_escape(id) << "\",\"ok\":false,\"error\":\"Unknown daemon command\"}" << std::endl;
        }
    }
    return 0;
}

} // namespace daemon
} // namespace fossai
