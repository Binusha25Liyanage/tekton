"""Filename rules: pattern -> settings applied automatically when files are added."""
import fnmatch


class Rule:
    def __init__(self, name, pattern, settings, enabled=True):
        self.name = name or pattern
        self.pattern = (pattern or "").strip()
        self.settings = dict(settings or {})
        self.enabled = enabled

    @classmethod
    def from_dict(cls, d):
        return cls(d.get("name"), d.get("pattern"), d.get("settings"), d.get("enabled", True))

    def to_dict(self):
        return {"name": self.name, "pattern": self.pattern, "settings": self.settings, "enabled": self.enabled}

    def matches(self, filename):
        p = self.pattern.lower()
        if not p:
            return False
        name = filename.lower()
        if "*" not in p and "?" not in p:
            return name.endswith(p) if p.startswith(".") else p in name   # extension / contains
        return fnmatch.fnmatch(name, p)

    def describe(self):
        return describe(self.settings)


class RuleSet:
    """Ordered rules; later matching rules override earlier ones."""

    def __init__(self, rules=()):
        self.rules = [r if isinstance(r, Rule) else Rule.from_dict(r) for r in rules]

    def apply(self, filename):
        over, names = {}, []
        for r in self.rules:
            if r.enabled and r.matches(filename):
                over.update(r.settings)
                names.append(r.name)
        return over, names

    def to_list(self):
        return [r.to_dict() for r in self.rules]

    def __len__(self):
        return len(self.rules)


def describe(settings):
    return ", ".join(f"{k.replace('_', ' ')}={v}" for k, v in (settings or {}).items()) or "(nothing)"


EXAMPLE_RULES = [
    Rule("Legal files", "legal", {"paper": "Legal"}),
    Rule("Outlet lists", "Active_Outlet_List", {"paper": "A4", "color": "Black & white"}),
    Rule("Excel tables", ".xlsx", {"orientation": "Landscape", "scaling": "Fit to page"}),
]
