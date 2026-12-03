import unittest

from engine.legal_watch import law_source_url


class LawSourceUrlTest(unittest.TestCase):
    def test_links_to_the_exact_law_version_on_law_go_kr(self):
        self.assertEqual(
            law_source_url("292277", "20261201"),
            "https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=292277&efYd=20261201",
        )

    def test_skips_a_missing_or_malformed_enforcement_date(self):
        expected = "https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=292277"
        self.assertEqual(law_source_url("292277"), expected)
        self.assertEqual(law_source_url("292277", "None"), expected)


if __name__ == "__main__":
    unittest.main()
