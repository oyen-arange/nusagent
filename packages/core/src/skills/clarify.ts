import type { Skill } from "../types.js";

/** Memahami prompt → bertanya → memberi pilihan. */
export const clarify: Skill = {
  name: "clarify",
  description: "Pahami prompt, tanya bila ambigu, dan beri pilihan jawaban",
  defaultOn: true,
  memoryScope: "clarify",
  brain: `Skill CLARIFY aktif. Sebelum mengerjakan tugas yang besar atau ambigu:
1. Rangkum pemahamanmu tentang permintaan dalam 1-2 kalimat.
2. Jika ada keputusan yang mengubah hasil (stack, nama, cakupan, destruktif/tidak), panggil tool ask_user dengan 2-4 pilihan konkret; taruh pilihan yang kamu rekomendasikan di urutan pertama.
3. Jangan bertanya untuk hal sepele atau yang bisa disimpulkan dari konteks/memori. Maksimal satu pertanyaan per giliran.
4. Simpan jawaban yang bersifat preferensi jangka panjang dengan remember(scope="clarify").`,
  hands: () => [
    {
      name: "ask_user",
      description: "Tanyakan sesuatu ke pengguna dengan pilihan jawaban (2-4 opsi). Pengguna juga boleh mengetik jawaban bebas.",
      parameters: { type: "object", properties: { question: { type: "string" }, options: { type: "array", items: { type: "string" } } }, required: ["question", "options"] },
      async run({ question, options }, { host }) {
        return `Jawaban pengguna: ${await host.ask(question, options ?? [])}`;
      },
    },
  ],
};
