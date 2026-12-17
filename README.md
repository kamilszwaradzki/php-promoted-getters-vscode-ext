# PHP Promoted Getters

VS Code / VSCodium extension that generates getters for PHP constructor-promoted properties.

## Usage

Put the cursor on a `private` or `protected` parameter of a constructor and press `Ctrl+.`:

- **Generate getter for `$name`** – one getter for that property,
- **Generate getters for all constructor properties** – every promoted property that has no getter yet.

The same "all properties" action is available in the command palette: **PHP: Generate getters for constructor properties**.

```php
public function __construct(private RouteStopId $id, private int $position)
{
}

public function id(): RouteStopId
{
    return $this->id;
}

public function position(): int
{
    return $this->position;
}
```

## Rules

- The getter is named like the property, without a `get` prefix.
- The return type is copied from the parameter; untyped parameters get no return type.
- If the constructor docblock has a more precise `@param` type (e.g. `list<Stop>` for `array`), the getter gets `/** @return list<Stop> */`.
- Existing methods with the same name (case-insensitive) are left alone, so running it twice changes nothing.
- New getters go right after the constructor, or after the getter of the previous parameter, keeping parameter order.
- `public` properties are skipped, including PHP 8.4 asymmetric visibility such as `public private(set)`.
- Indentation (spaces or tabs) and line endings follow the file.

## Development

```bash
npm install
npm test          # compiles and runs the unit tests
npm run package   # builds php-promoted-getters-<version>.vsix
codium --install-extension php-promoted-getters-0.1.0.vsix
```

The parser in `src/core.ts` has no VS Code dependency and is covered by `test/core.test.ts`.
