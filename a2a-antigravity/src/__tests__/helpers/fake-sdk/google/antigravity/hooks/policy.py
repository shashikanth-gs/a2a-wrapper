def allow_all():
  return ("allow_all",)


def deny_all():
  return ("deny_all",)


def allow(tool):
  return ("allow", tool)


def deny(tool):
  return ("deny", tool)


def ask_user(tool, handler=None, name=""):
  return ("ask_user", tool, handler)
