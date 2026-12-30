package brain

import "testing"

func TestDriveQueryForScope(t *testing.T) {
	cases := []struct {
		in      string
		wantQ   string
		wantOK  bool
	}{
		{"", "starred = true and trashed = false", true},
		{"starred", "starred = true and trashed = false", true},
		{"STARRED", "starred = true and trashed = false", true},
		{"off", "", false},
		{"none", "", false},
		{"my_drive", "trashed = false", true},
		{"folder:1AbC_def-123", "'1AbC_def-123' in parents and trashed = false", true},
		{"folder:1Ab'C", "'1AbC' in parents and trashed = false", true},
		{"folder:", "", false},
		{"unknown", "starred = true and trashed = false", true},
	}
	for _, tc := range cases {
		q, ok := driveQueryForScope(tc.in)
		if ok != tc.wantOK || q != tc.wantQ {
			t.Errorf("driveQueryForScope(%q) = (%q, %v), want (%q, %v)", tc.in, q, ok, tc.wantQ, tc.wantOK)
		}
	}
}

func TestDriveHasScope(t *testing.T) {
	if driveHasScope([]string{"openid", "https://www.googleapis.com/auth/gmail.readonly"}) {
		t.Fatal("gmail-only scopes must not satisfy driveHasScope")
	}
	if !driveHasScope([]string{"https://www.googleapis.com/auth/drive.readonly"}) {
		t.Fatal("drive.readonly must satisfy driveHasScope")
	}
	if !driveHasScope([]string{"https://www.googleapis.com/auth/drive"}) {
		t.Fatal("full drive scope must satisfy driveHasScope")
	}
}
